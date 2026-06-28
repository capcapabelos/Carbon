// lib/workers/table-export/destination.ts
// The WRITE side of the export engine. The polling adapters are SELECT-only,
// so the engine connects to the destination database directly (with the same
// decrypted source credential) and runs introspection + a single atomic
// transaction (TRUNCATE + batched INSERT, all-or-nothing). PostgreSQL is
// implemented here; other relational destinations throw a typed
// `unsupported_destination` until their writers land.

import crypto from 'crypto';
import { TableExportError } from './errors';
import { diagnoseWriteError } from './diagnose';
import type { WriteDiagnostics } from './diagnose';

export interface DestColumn {
  name: string;
  /** information_schema data_type, e.g. "character varying", "numeric". */
  type: string;
  /** character_maximum_length for varchar/char (null ⇒ unbounded, e.g. text). */
  maxLength?: number | null;
  /** numeric_precision / numeric_scale for numeric/decimal columns. */
  precision?: number | null;
  scale?: number | null;
  /** is_nullable = 'YES'. */
  nullable?: boolean;
  /** udt_name, e.g. "varchar", "bpchar", "numeric", "int4". */
  udtName?: string;
}

export interface DestinationCredentials {
  host?: string;
  port?: number;
  user?: string;
  username?: string;
  password?: string;
  database?: string;
  ssl?: boolean | Record<string, unknown>;
  // Oracle: connection descriptor instead of host/port/database.
  connectionString?: string;
  serviceName?: string;
  sid?: string;
  // SQL Server: `server` alias + explicit TLS toggle (NOT `ssl`).
  server?: string;
  encrypt?: boolean;
  // Azure Cosmos DB (SharedKey): account + master key (database reuses `database`).
  account?: string;
  key?: string;
  // AWS DynamoDB (SigV4): access key pair + region (sessionToken for STS creds).
  accessKeyId?: string;
  secretAccessKey?: string;
  sessionToken?: string;
  region?: string;
  // Microsoft Excel (Graph): OAuth — a direct access token, or client-credentials
  // (clientId + clientSecret + tenantId); optional driveId for SharePoint/Teams.
  accessToken?: string;
  clientId?: string;
  clientSecret?: string;
  tenantId?: string;
  driveId?: string;
  // Apache HBase (REST gateway / Stargate): reuses server + port + user +
  // password; authScheme selects the gateway auth (Basic by default).
  authScheme?: string;
}

/** A bound write transaction. truncate + insert run on a single connection
 *  inside BEGIN/COMMIT so a mid-export failure rolls back cleanly (the
 *  destination is never left truncated + partially written). */
export interface DestinationTx {
  truncate(schema: string, table: string): Promise<void>;
  insert(schema: string, table: string, columns: string[], rows: unknown[][], batchSize: number, diag?: WriteDiagnostics): Promise<number>;
  /** Upsert: INSERT … ON CONFLICT (conflictColumns) DO UPDATE — never deletes. */
  upsert(schema: string, table: string, columns: string[], conflictColumns: string[], rows: unknown[][], batchSize: number, diag?: WriteDiagnostics): Promise<number>;
  commit(): Promise<void>;
  rollback(): Promise<void>;
}

export interface DestinationWriter {
  /** Schemaless destinations (e.g. document stores) have no fixed column schema,
   *  so the engine skips strict column-existence + type validation for them. */
  readonly schemaless?: boolean;
  /** Schemaless writers that still constrain the SOURCE column types they accept
   *  (e.g. HBase, reached through Foundry's relational CData/JDBC contract:
   *  Array/Map/Struct and other non-scalar types have no cell representation and
   *  fail the export). The engine validates mapped source columns against this set
   *  even though it skips the relational dest-column existence/compat checks.
   *  Omitted ⇒ no source-type restriction (Cosmos/DynamoDB are true JSON stores
   *  that accept nested values). */
  readonly unsupportedSourceTypes?: ReadonlySet<string>;
  connect(): Promise<void>;
  /** Existing columns of the destination table. Empty array ⇒ table not found
   *  (relational writers). Schemaless writers return [] after confirming the
   *  destination exists out-of-band (and throw table_not_found themselves). */
  getColumns(schema: string, table: string): Promise<DestColumn[]>;
  /** Primary-key column names of the destination table, in key order (empty ⇒
   *  no primary key). The ON CONFLICT target for Merge mode. */
  getPrimaryKey(schema: string, table: string): Promise<string[]>;
  beginTransaction(): Promise<DestinationTx>;
  close(): Promise<void>;
}

// ── PostgreSQL ──────────────────────────────────────────────────────

function pgQuoteIdent(name: string): string {
  return `"${String(name).replace(/"/g, '""')}"`;
}

// Turn a failed batch write into a precise, cell-level error when we can localise
// it (diagnose.ts re-scans the batch against the column metadata to find the
// exact column/row/value); otherwise return the original error so the caller's
// SQLSTATE-only mapper handles it. `offset` is the batch's start within the rows
// passed to insert/upsert, so the right slice of row_indexes is used.
function diagnoseBatch(
  err: unknown,
  diag: WriteDiagnostics | undefined,
  columns: string[],
  batch: unknown[][],
  offset: number,
  schema: string,
  table: string,
): unknown {
  if (!diag) return err;
  const rowIndexes = diag.rowIndexes.slice(offset, offset + batch.length);
  const rich = diagnoseWriteError(err, { columns, meta: diag.meta, rows: batch, rowIndexes, schema, table });
  return rich ?? err;
}

// ── Driver-error normalization ──────────────────────────────────────
// diagnose.ts + errors.ts both key off the Postgres error SHAPE: a SQLSTATE
// `code` plus optional `column`/`constraint`/`detail`. Non-PG drivers expose
// their own codes/shapes, so each dialect writer maps its driver error into
// this flat PG-shaped object BEFORE handing it to diagnoseBatch. Built as a
// plain literal (NOT Object.assign over the driver error — oracledb errors carry
// non-enumerable own props that Object.assign would silently drop).
function shapedPgError(
  code: string,
  fields: { column?: string; constraint?: string; detail?: string; message?: string },
  orig: any,
): { code: string; column?: string; constraint?: string; detail?: string; message: string; originalError: any } {
  return {
    code,
    column: fields.column,
    constraint: fields.constraint,
    detail: fields.detail,
    message: fields.message ?? String(orig?.message ?? orig),
    originalError: orig,
  };
}

// mysql2 surfaces a numeric `errno`. Map the write-path ones to PG SQLSTATEs so
// 22001/22003 reach the cell-level diagnoser (which re-scans the batch against
// column metadata — driver-independent) and 23502/23505/23503 reach code-level
// messages. Unmapped → return the original error → falls through to `unknown`.
export function normalizeMysqlError(err: any): any {
  switch (err?.errno) {
    case 1406: return shapedPgError('22001', {}, err);                                   // data too long
    case 1264: return shapedPgError('22003', {}, err);                                   // out of range
    case 1048: {                                                                          // column cannot be null
      const column = /Column '([^']+)' cannot be null/i.exec(String(err?.message ?? ''))?.[1];
      return shapedPgError('23502', { column }, err);
    }
    case 1062: {                                                                          // duplicate entry
      const constraint = /for key '([^']+)'/i.exec(String(err?.message ?? ''))?.[1];
      return shapedPgError('23505', { constraint }, err);
    }
    case 1452: {                                                                          // FK: missing parent (insert)
      const constraint = /CONSTRAINT `([^`]+)`/i.exec(String(err?.message ?? ''))?.[1];
      return shapedPgError('23503', { constraint }, err);
    }
    default: return err;
  }
}

class PostgresTx implements DestinationTx {
  private released = false;
  constructor(private readonly client: any) {}

  // Release the pooled connection exactly once. A failed commit() releases, then
  // execute() calls rollback() — without this guard that double-releases.
  private safeRelease(): void {
    if (this.released) return;
    this.released = true;
    try { this.client.release(); } catch { /* ignore */ }
  }

  async truncate(schema: string, table: string): Promise<void> {
    const ident = `${pgQuoteIdent(schema)}.${pgQuoteIdent(table)}`;
    // TRUNCATE is the fast path, but Postgres refuses it when ANOTHER table
    // references this one via a foreign key ("cannot truncate a table referenced
    // in a foreign key constraint") — it can't enforce referential integrity in
    // bulk. Fall back to DELETE, which IS FK-aware, inside a savepoint so the
    // failed TRUNCATE doesn't abort the surrounding export transaction. (DELETE
    // still errors if real child rows would be orphaned — that's correct.)
    await this.client.query('SAVEPOINT export_clear');
    try {
      await this.client.query(`TRUNCATE TABLE ${ident}`);
      await this.client.query('RELEASE SAVEPOINT export_clear');
    } catch (err: any) {
      const isFkTruncate = err?.code === '0A000' || /referenced in a foreign key/i.test(String(err?.message || ''));
      if (!isFkTruncate) throw err;
      await this.client.query('ROLLBACK TO SAVEPOINT export_clear');
      try {
        await this.client.query(`DELETE FROM ${ident}`);
        await this.client.query('RELEASE SAVEPOINT export_clear');
      } catch (delErr: any) {
        // DELETE blocked by real child rows (23503 foreign_key_violation): the
        // table can't be cleared without orphaning referencing rows. Surface an
        // actionable error instead of the raw Postgres message.
        if (delErr?.code === '23503') {
          const ref = delErr?.table ? ` by "${delErr.table}"` : '';
          const fk = delErr?.constraint ? ` (foreign key "${delErr.constraint}")` : '';
          throw new TableExportError(
            'fk_referenced',
            `Can't replace ${ident}: its rows are still referenced${ref}${fk}. Use the "Merge" export mode to update rows in place — it never deletes, so it won't break the foreign key — or on your database make that foreign key ON DELETE CASCADE or DEFERRABLE.`,
          );
        }
        throw delErr;
      }
    }
  }

  async insert(schema: string, table: string, columns: string[], rows: unknown[][], batchSize: number, diag?: WriteDiagnostics): Promise<number> {
    if (rows.length === 0) return 0;
    const target = `${pgQuoteIdent(schema)}.${pgQuoteIdent(table)}`;
    const colList = columns.map(pgQuoteIdent).join(', ');
    const size = Math.max(1, Math.min(batchSize || 1000, 5000));
    let written = 0;
    for (let i = 0; i < rows.length; i += size) {
      const batch = rows.slice(i, i + size);
      const placeholders: string[] = [];
      const params: unknown[] = [];
      let p = 0;
      for (const row of batch) {
        const cells = columns.map(() => `$${++p}`);
        placeholders.push(`(${cells.join(', ')})`);
        for (let c = 0; c < columns.length; c += 1) {
          const v = row[c];
          params.push(v === undefined ? null : v);
        }
      }
      const sql = `INSERT INTO ${target} (${colList}) VALUES ${placeholders.join(', ')}`;
      try {
        const res = await this.client.query(sql, params);
        written += res.rowCount ?? batch.length;
      } catch (err) {
        throw diagnoseBatch(err, diag, columns, batch, i, schema, table);
      }
    }
    return written;
  }

  async upsert(schema: string, table: string, columns: string[], conflictColumns: string[], rows: unknown[][], batchSize: number, diag?: WriteDiagnostics): Promise<number> {
    if (rows.length === 0) return 0;
    const target = `${pgQuoteIdent(schema)}.${pgQuoteIdent(table)}`;
    const colList = columns.map(pgQuoteIdent).join(', ');
    const conflictList = conflictColumns.map(pgQuoteIdent).join(', ');
    // Update every non-key column from the incoming row; if the mapping is keys-
    // only there's nothing to update, so a conflict is a no-op.
    const updateCols = columns.filter((c) => !conflictColumns.includes(c));
    const action = updateCols.length > 0
      ? `DO UPDATE SET ${updateCols.map((c) => `${pgQuoteIdent(c)} = EXCLUDED.${pgQuoteIdent(c)}`).join(', ')}`
      : 'DO NOTHING';
    const size = Math.max(1, Math.min(batchSize || 1000, 5000));
    let written = 0;
    for (let i = 0; i < rows.length; i += size) {
      const batch = rows.slice(i, i + size);
      const placeholders: string[] = [];
      const params: unknown[] = [];
      let p = 0;
      for (const row of batch) {
        const cells = columns.map(() => `$${++p}`);
        placeholders.push(`(${cells.join(', ')})`);
        for (let c = 0; c < columns.length; c += 1) {
          const v = row[c];
          params.push(v === undefined ? null : v);
        }
      }
      const sql = `INSERT INTO ${target} (${colList}) VALUES ${placeholders.join(', ')} ON CONFLICT (${conflictList}) ${action}`;
      try {
        const res = await this.client.query(sql, params);
        written += res.rowCount ?? batch.length;
      } catch (err) {
        throw diagnoseBatch(err, diag, columns, batch, i, schema, table);
      }
    }
    return written;
  }

  async commit(): Promise<void> {
    try { await this.client.query('COMMIT'); }
    finally { this.safeRelease(); }
  }

  async rollback(): Promise<void> {
    try { await this.client.query('ROLLBACK'); }
    catch { /* ignore */ }
    finally { this.safeRelease(); }
  }
}

class PostgresDestinationWriter implements DestinationWriter {
  private pool: any = null;
  constructor(private readonly creds: DestinationCredentials) {}

  async connect(): Promise<void> {
    let pg: any;
    try {
      pg = await import('pg');
    } catch {
      throw new TableExportError('connection_failed', 'PostgreSQL driver is not available');
    }
    this.pool = new pg.Pool({
      host: this.creds.host,
      port: this.creds.port || 5432,
      user: this.creds.user || this.creds.username,
      password: this.creds.password,
      database: this.creds.database,
      ssl: this.creds.ssl !== false ? { rejectUnauthorized: false } : undefined,
      max: 4,
      connectionTimeoutMillis: 15_000,
      idleTimeoutMillis: 30_000,
    });
    try {
      const client = await this.pool.connect();
      try { await client.query('SELECT 1'); } finally { client.release(); }
    } catch (e: any) {
      throw new TableExportError('connection_failed', `Could not connect to the destination: ${e?.message ?? e}`);
    }
  }

  async getColumns(schema: string, table: string): Promise<DestColumn[]> {
    const { rows } = await this.pool.query(
      `SELECT column_name, data_type, character_maximum_length,
              numeric_precision, numeric_scale, is_nullable, udt_name
         FROM information_schema.columns
        WHERE table_schema = $1 AND table_name = $2
        ORDER BY ordinal_position`,
      [schema, table],
    );
    return (rows ?? []).map((r: any) => ({
      name: r.column_name as string,
      type: r.data_type as string,
      maxLength: r.character_maximum_length ?? null,
      precision: r.numeric_precision ?? null,
      scale: r.numeric_scale ?? null,
      nullable: r.is_nullable === 'YES',
      udtName: r.udt_name as string,
    }));
  }

  async getPrimaryKey(schema: string, table: string): Promise<string[]> {
    const { rows } = await this.pool.query(
      `SELECT a.attname AS name
         FROM pg_index i
         JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey)
        WHERE i.indrelid = format('%I.%I', $1::text, $2::text)::regclass AND i.indisprimary
        ORDER BY array_position(i.indkey, a.attnum)`,
      [schema, table],
    );
    return (rows ?? []).map((r: any) => r.name as string);
  }

  async beginTransaction(): Promise<DestinationTx> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
    } catch (e) {
      client.release();
      throw e;
    }
    return new PostgresTx(client);
  }

  async close(): Promise<void> {
    if (this.pool) {
      try { await this.pool.end(); } catch { /* ignore */ }
      this.pool = null;
    }
  }
}

// ── MySQL ───────────────────────────────────────────────────────────

export function mysqlQuoteIdent(name: string): string {
  return `\`${String(name).replace(/`/g, '``')}\``;
}

// For MySQL, "schema" == database. Coalesce ONLY the empty / Postgres-default
// case — never rewrite a real database literally named "public".
function mysqlResolveDb(schema: string, defaultDb?: string): string {
  return (schema && schema !== 'public') ? schema : (defaultDb || schema);
}

function mysqlQualified(schema: string, table: string, defaultDb?: string): string {
  return `${mysqlQuoteIdent(mysqlResolveDb(schema, defaultDb))}.${mysqlQuoteIdent(table)}`;
}

// Cap the multi-row batch so the text-protocol packet stays well under
// max_allowed_packet (~60k param budget), independent of the user's batch size.
export function mysqlBatchSize(batchSize: number | undefined, cols: number): number {
  return Math.max(1, Math.min(batchSize || 1000, 5000, Math.floor(60000 / Math.max(1, cols))));
}

class MysqlTx implements DestinationTx {
  private released = false;
  constructor(private readonly conn: any, private readonly defaultDb?: string) {}

  private safeRelease(): void {
    if (this.released) return;
    this.released = true;
    try { this.conn.release(); } catch { /* ignore */ }
  }

  async truncate(schema: string, table: string): Promise<void> {
    const ident = mysqlQualified(schema, table, this.defaultDb);
    // MySQL TRUNCATE is DDL → an implicit COMMIT, which would defeat the export's
    // all-or-nothing transaction (and it fails outright when FK-referenced). Use a
    // transactional, FK-aware DELETE instead. NOTE: DELETE honours ON DELETE CASCADE
    // and will cascade into child tables during a replace-mode export — where PG's
    // TRUNCATE would have errored. That divergence is intentional + documented.
    try {
      await this.conn.query(`DELETE FROM ${ident}`);
    } catch (err: any) {
      if (err?.errno === 1451 || err?.errno === 1217) {
        throw new TableExportError(
          'fk_referenced',
          `Can't replace ${ident}: its rows are still referenced by a foreign key. Use the "Merge" export mode to update rows in place — it never deletes, so it won't break the foreign key — or make that foreign key ON DELETE CASCADE.`,
        );
      }
      throw err;
    }
  }

  async insert(schema: string, table: string, columns: string[], rows: unknown[][], batchSize: number, diag?: WriteDiagnostics): Promise<number> {
    if (rows.length === 0) return 0;
    const target = mysqlQualified(schema, table, this.defaultDb);
    const colList = columns.map(mysqlQuoteIdent).join(', ');
    const size = mysqlBatchSize(batchSize, columns.length);
    const rowPlaceholder = `(${columns.map(() => '?').join(', ')})`;
    let written = 0;
    for (let i = 0; i < rows.length; i += size) {
      const batch = rows.slice(i, i + size);
      const params: unknown[] = [];
      for (const row of batch) {
        for (let c = 0; c < columns.length; c += 1) params.push(row[c] === undefined ? null : row[c]);
      }
      const sql = `INSERT INTO ${target} (${colList}) VALUES ${batch.map(() => rowPlaceholder).join(', ')}`;
      try {
        const [res] = await this.conn.query(sql, params);
        written += (res?.affectedRows ?? batch.length);
      } catch (err) {
        throw diagnoseBatch(normalizeMysqlError(err), diag, columns, batch, i, schema, table);
      }
    }
    return written;
  }

  async upsert(schema: string, table: string, columns: string[], conflictColumns: string[], rows: unknown[][], batchSize: number, diag?: WriteDiagnostics): Promise<number> {
    if (rows.length === 0) return 0;
    const target = mysqlQualified(schema, table, this.defaultDb);
    const colList = columns.map(mysqlQuoteIdent).join(', ');
    const updateCols = columns.filter((c) => !conflictColumns.includes(c));
    // MySQL has no DO NOTHING — a keys-only mapping self-assigns a key column (no-op).
    // ⚠ ON DUPLICATE KEY UPDATE fires on ANY unique/PK index, not just the resolved
    // primary key — a stray secondary UNIQUE index would silently update the wrong
    // row where PG's ON CONFLICT (pk) raises. Acceptable for now but documented.
    const setClause = updateCols.length > 0
      ? updateCols.map((c) => `${mysqlQuoteIdent(c)} = VALUES(${mysqlQuoteIdent(c)})`).join(', ')
      : `${mysqlQuoteIdent(conflictColumns[0])} = ${mysqlQuoteIdent(conflictColumns[0])}`;
    const size = mysqlBatchSize(batchSize, columns.length);
    const rowPlaceholder = `(${columns.map(() => '?').join(', ')})`;
    let written = 0;
    for (let i = 0; i < rows.length; i += size) {
      const batch = rows.slice(i, i + size);
      const params: unknown[] = [];
      for (const row of batch) {
        for (let c = 0; c < columns.length; c += 1) params.push(row[c] === undefined ? null : row[c]);
      }
      const sql = `INSERT INTO ${target} (${colList}) VALUES ${batch.map(() => rowPlaceholder).join(', ')} ON DUPLICATE KEY UPDATE ${setClause}`;
      try {
        await this.conn.query(sql, params);
        // affectedRows lies for ON DUPLICATE KEY UPDATE (1/insert, 2/update, 0/no-change) → count input rows.
        written += batch.length;
      } catch (err) {
        throw diagnoseBatch(normalizeMysqlError(err), diag, columns, batch, i, schema, table);
      }
    }
    return written;
  }

  async commit(): Promise<void> {
    try { await this.conn.query('COMMIT'); }
    finally { this.safeRelease(); }
  }

  async rollback(): Promise<void> {
    try { await this.conn.query('ROLLBACK'); }
    catch { /* ignore */ }
    finally { this.safeRelease(); }
  }
}

class MysqlDestinationWriter implements DestinationWriter {
  private pool: any = null;
  constructor(private readonly creds: DestinationCredentials) {}

  async connect(): Promise<void> {
    let mysql: any;
    try {
      mysql = await import('mysql2/promise');
    } catch {
      throw new TableExportError('connection_failed', 'MySQL driver is not available');
    }
    this.pool = mysql.createPool({
      host: this.creds.host,
      port: this.creds.port || 3306,
      user: this.creds.user || this.creds.username,
      password: this.creds.password,
      database: this.creds.database,
      connectTimeout: 15_000,
      connectionLimit: 4,
      waitForConnections: true,
      // Only enable TLS when the credential asks for it — mysql2 forces TLS the
      // moment `ssl` is set, and most dev MySQLs have none. Matches the discovery routes.
      ...(this.creds.ssl
        ? { ssl: typeof this.creds.ssl === 'object' ? this.creds.ssl : { rejectUnauthorized: false } }
        : {}),
    });
    try {
      const conn = await this.pool.getConnection();
      try { await conn.query('SELECT 1'); } finally { conn.release(); }
    } catch (e: any) {
      throw new TableExportError('connection_failed', `Could not connect to the destination: ${e?.message ?? e}`);
    }
  }

  async getColumns(schema: string, table: string): Promise<DestColumn[]> {
    const [rows] = await this.pool.query(
      `SELECT COLUMN_NAME, DATA_TYPE, CHARACTER_MAXIMUM_LENGTH, NUMERIC_PRECISION, NUMERIC_SCALE, IS_NULLABLE
         FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?
        ORDER BY ORDINAL_POSITION`,
      [mysqlResolveDb(schema, this.creds.database), table],
    );
    return ((rows ?? []) as any[]).map((r) => ({
      name: r.COLUMN_NAME as string,
      // The MySQL source sync resolves columns through the adapter-type REGISTRY
      // (mysqlTypeToNativeKey → 'mysql:<DATA_TYPE>' → normalizeDbType), NOT the
      // legacy fallback. To keep a self-export symmetric the dest must emit the
      // SAME 'mysql:<DATA_TYPE>' so both sides normalise identically. Bare DATA_TYPE
      // diverges for types the legacy branch doesn't know (e.g. YEAR→String vs
      // registry→numeric); COLUMN_TYPE would carry the '(1)' that flips tinyint→Boolean.
      type: `mysql:${r.DATA_TYPE}`,
      maxLength: r.CHARACTER_MAXIMUM_LENGTH ?? null,
      precision: r.NUMERIC_PRECISION ?? null,
      scale: r.NUMERIC_SCALE ?? null,
      nullable: r.IS_NULLABLE === 'YES',
      udtName: r.DATA_TYPE as string, // bare, so diagnose.ts typeLabel can render varchar(n)/char(n)
    }));
  }

  async getPrimaryKey(schema: string, table: string): Promise<string[]> {
    const [rows] = await this.pool.query(
      `SELECT COLUMN_NAME FROM information_schema.KEY_COLUMN_USAGE
        WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND CONSTRAINT_NAME = 'PRIMARY'
        ORDER BY ORDINAL_POSITION`,
      [mysqlResolveDb(schema, this.creds.database), table],
    );
    return ((rows ?? []) as any[]).map((r) => r.COLUMN_NAME as string);
  }

  async beginTransaction(): Promise<DestinationTx> {
    const conn = await this.pool.getConnection();
    try {
      // STRICT mode is a SESSION setting (not transactional) → set it BEFORE START
      // TRANSACTION. Without it MySQL silently truncates/coerces/zero-fills bad
      // values instead of erroring (errno 1406/1264/1048 never fire) — the entire
      // diagnostics layer goes dark and a corrupt write is marked succeeded.
      await conn.query("SET SESSION sql_mode = 'STRICT_ALL_TABLES'");
      await conn.query('START TRANSACTION');
    } catch (e) {
      conn.release();
      throw e;
    }
    return new MysqlTx(conn, this.creds.database);
  }

  async close(): Promise<void> {
    if (this.pool) {
      try { await this.pool.end(); } catch { /* ignore */ }
      this.pool = null;
    }
  }
}

// ── SQL Server ──────────────────────────────────────────────────────

export function msQuoteIdent(name: string): string {
  return `[${String(name).replace(/]/g, ']]')}]`;
}

// run-export hands us `cfg.destination_schema || 'public'`. SQL Server has no
// 'public' schema (that's a Postgres default), so 'public'/empty → 'dbo' (SQL
// Server's default schema). A real schema picked in the UI passes through.
function msResolveSchema(schema: string): string {
  return (!schema || schema === 'public') ? 'dbo' : schema;
}

function msQualified(schema: string, table: string): string {
  return `${msQuoteIdent(msResolveSchema(schema))}.${msQuoteIdent(table)}`;
}

// SQL Server caps a Request at 2100 parameters and a VALUES table-value
// constructor at 1000 rows — clamp on BOTH.
export function msBatchSize(batchSize: number | undefined, cols: number): number {
  const perRequestCap = Math.max(1, Math.floor((2100 - 1) / Math.max(1, cols)));
  return Math.max(1, Math.min(batchSize || 1000, 5000, perRequestCap, 1000));
}

// mssql surfaces the SQLSTATE-equivalent on `err.number` (also err.originalError.info.number).
export function normalizeMssqlError(err: any): any {
  const num = err?.number ?? err?.originalError?.info?.number;
  switch (num) {
    case 8152: case 2628: return shapedPgError('22001', {}, err);                          // string/binary truncated
    case 8115: case 232:  return shapedPgError('22003', {}, err);                          // arithmetic overflow
    case 515: {                                                                            // cannot insert NULL into 'col'
      const column = /column '([^']+)'/i.exec(String(err?.message ?? ''))?.[1];
      return shapedPgError('23502', { column }, err);
    }
    case 2627: case 2601: case 8672: {                                                     // unique / dup index / MERGE multi-match
      const m = /constraint ['"]([^'"]+)['"]|index ['"]([^'"]+)['"]/i.exec(String(err?.message ?? ''));
      return shapedPgError('23505', { constraint: m?.[1] ?? m?.[2] }, err);
    }
    case 547: {                                                                            // REFERENCE constraint (FK on insert)
      const m = /constraint ['"]([^'"]+)['"]/i.exec(String(err?.message ?? ''));
      return shapedPgError('23503', { constraint: m?.[1] }, err);
    }
    default: return err;
  }
}

class SqlServerTx implements DestinationTx {
  private released = false; // mssql's Transaction owns its connection — guard double commit/rollback
  constructor(private readonly mssql: any, private readonly tx: any) {}

  private req(): any { return new this.mssql.Request(this.tx); }

  async truncate(schema: string, table: string): Promise<void> {
    const ident = msQualified(schema, table);
    // T-SQL savepoint (no RELEASE statement exists). TRUNCATE is fast but blocked
    // (4712) when FK-referenced → roll back to the savepoint and DELETE (FK-aware).
    await this.req().query('SAVE TRANSACTION export_clear');
    try {
      await this.req().query(`TRUNCATE TABLE ${ident}`);
    } catch (err: any) {
      const num = err?.number ?? err?.originalError?.info?.number;
      if (!(num === 4712 || /referenced by a FOREIGN KEY/i.test(String(err?.message || '')))) throw err;
      // Roll the failed TRUNCATE back to the savepoint; if the tx is doomed
      // (XACT_STATE=-1) the rollback throws → surface the ORIGINAL FK error.
      try { await this.req().query('ROLLBACK TRANSACTION export_clear'); } catch { throw err; }
      try {
        await this.req().query(`DELETE FROM ${ident}`);
      } catch (de: any) {
        const dn = de?.number ?? de?.originalError?.info?.number;
        if (dn === 547) {
          throw new TableExportError(
            'fk_referenced',
            `Can't replace ${ident}: its rows are still referenced by a foreign key. Use the "Merge" export mode to update rows in place — it never deletes, so it won't break the foreign key — or make that foreign key ON DELETE CASCADE.`,
          );
        }
        throw de;
      }
    }
  }

  private bindRow(req: any, columns: string[], row: unknown[], startP: number): { cells: string[]; nextP: number } {
    const cells: string[] = [];
    let p = startP;
    for (let c = 0; c < columns.length; c += 1) {
      const name = `p${p}`;
      req.input(name, row[c] === undefined ? null : row[c]);
      cells.push(`@${name}`);
      p += 1;
    }
    return { cells, nextP: p };
  }

  async insert(schema: string, table: string, columns: string[], rows: unknown[][], batchSize: number, diag?: WriteDiagnostics): Promise<number> {
    if (rows.length === 0) return 0;
    const target = msQualified(schema, table);
    const colList = columns.map(msQuoteIdent).join(', ');
    const size = msBatchSize(batchSize, columns.length);
    let written = 0;
    for (let i = 0; i < rows.length; i += size) {
      const batch = rows.slice(i, i + size);
      const req = this.req();
      const valueRows: string[] = [];
      let p = 0;
      for (const row of batch) {
        const { cells, nextP } = this.bindRow(req, columns, row, p);
        valueRows.push(`(${cells.join(', ')})`);
        p = nextP;
      }
      const sql = `INSERT INTO ${target} (${colList}) VALUES ${valueRows.join(', ')}`;
      try {
        await req.query(sql);
        written += batch.length; // rows exported = source rows written (avoids rowsAffected array / trigger inflation)
      } catch (err) {
        throw diagnoseBatch(normalizeMssqlError(err), diag, columns, batch, i, schema, table);
      }
    }
    return written;
  }

  async upsert(schema: string, table: string, columns: string[], conflictColumns: string[], rows: unknown[][], batchSize: number, diag?: WriteDiagnostics): Promise<number> {
    if (rows.length === 0) return 0;
    const target = msQualified(schema, table);
    const updateCols = columns.filter((c) => !conflictColumns.includes(c));
    const srcColList = columns.map(msQuoteIdent).join(', ');
    const onClause = conflictColumns.map((c) => `T.${msQuoteIdent(c)} = S.${msQuoteIdent(c)}`).join(' AND ');
    // Keys-only mapping → omit WHEN MATCHED (insert-or-skip = DO NOTHING).
    const matchedClause = updateCols.length > 0
      ? `WHEN MATCHED THEN UPDATE SET ${updateCols.map((c) => `T.${msQuoteIdent(c)} = S.${msQuoteIdent(c)}`).join(', ')} `
      : '';
    const insertCols = columns.map(msQuoteIdent).join(', ');
    const insertVals = columns.map((c) => `S.${msQuoteIdent(c)}`).join(', ');
    const size = msBatchSize(batchSize, columns.length);
    let written = 0;
    for (let i = 0; i < rows.length; i += size) {
      const batch = rows.slice(i, i + size);
      const req = this.req();
      const valueRows: string[] = [];
      let p = 0;
      for (const row of batch) {
        const { cells, nextP } = this.bindRow(req, columns, row, p);
        valueRows.push(`(${cells.join(', ')})`);
        p = nextP;
      }
      // MERGE must terminate with a semicolon.
      const sql = `MERGE INTO ${target} AS T USING (VALUES ${valueRows.join(', ')}) AS S (${srcColList}) ON ${onClause} ${matchedClause}WHEN NOT MATCHED THEN INSERT (${insertCols}) VALUES (${insertVals});`;
      try {
        await req.query(sql);
        written += batch.length;
      } catch (err) {
        throw diagnoseBatch(normalizeMssqlError(err), diag, columns, batch, i, schema, table);
      }
    }
    return written;
  }

  async commit(): Promise<void> {
    if (this.released) return;
    this.released = true;
    await this.tx.commit();
  }

  async rollback(): Promise<void> {
    if (this.released) return;
    this.released = true;
    try { await this.tx.rollback(); } catch { /* ignore */ }
  }
}

class SqlServerDestinationWriter implements DestinationWriter {
  private mssql: any = null;
  private pool: any = null;
  constructor(private readonly creds: DestinationCredentials) {}

  // Under the tsx worker runtime `import('mssql')` puts ConnectionPool/Transaction/
  // Request on `.default`, not the namespace — resolve once.
  private async driver(): Promise<any> {
    if (this.mssql) return this.mssql;
    let ns: any;
    try { ns = await import('mssql'); }
    catch { throw new TableExportError('connection_failed', 'SQL Server driver is not available'); }
    this.mssql = ns.default ?? ns;
    return this.mssql;
  }

  async connect(): Promise<void> {
    const mssql = await this.driver();
    const server = this.creds.host || this.creds.server;
    // The SQL Server credential carries a top-level `encrypt` (NOT `ssl`, which is
    // never populated for this service). A server with encrypt:false must not be
    // forced to TLS — read `encrypt`.
    const encrypt = this.creds.encrypt !== false;
    const cfg = {
      server,
      port: this.creds.port || 1433,
      user: this.creds.user || this.creds.username,
      password: this.creds.password,
      database: this.creds.database,
      pool: { max: 4, min: 0, idleTimeoutMillis: 30_000 },
      options: { encrypt, trustServerCertificate: true },
      connectionTimeout: 15_000,
      requestTimeout: 60_000,
    };
    try {
      // Own ConnectionPool (NOT the global mssql.connect, which is process-wide).
      this.pool = new mssql.ConnectionPool(cfg);
      await this.pool.connect();
      await this.pool.request().query('SELECT 1 AS ok');
    } catch (e: any) {
      try { await this.pool?.close(); } catch { /* ignore */ }
      this.pool = null;
      throw new TableExportError('connection_failed', `Could not connect to the destination: ${e?.message ?? e}`);
    }
  }

  async getColumns(schema: string, table: string): Promise<DestColumn[]> {
    const req = this.pool.request();
    req.input('schema', msResolveSchema(schema));
    req.input('table', table);
    const res = await req.query(
      `SELECT COLUMN_NAME, DATA_TYPE, CHARACTER_MAXIMUM_LENGTH, NUMERIC_PRECISION, NUMERIC_SCALE, IS_NULLABLE
         FROM INFORMATION_SCHEMA.COLUMNS
        WHERE TABLE_SCHEMA = @schema AND TABLE_NAME = @table
        ORDER BY ORDINAL_POSITION`,
    );
    return ((res?.recordset ?? []) as any[]).map((r) => ({
      name: r.COLUMN_NAME as string,
      // 'mssql:<DATA_TYPE>' — the SQL Server source sync normalises via the registry
      // (mssqlTypeToNativeKey → 'mssql:<type>'), NOT the legacy fallback, so the dest
      // must emit the same prefixed key for a symmetric self-export.
      type: `mssql:${String(r.DATA_TYPE).toLowerCase()}`,
      // CHARACTER_MAXIMUM_LENGTH = -1 means varchar(max)/nvarchar(max)/varbinary(max)
      // (unbounded) — null it, else the too-long re-scan fires on every value.
      maxLength: r.CHARACTER_MAXIMUM_LENGTH === -1 ? null : (r.CHARACTER_MAXIMUM_LENGTH ?? null),
      precision: r.NUMERIC_PRECISION ?? null,
      scale: r.NUMERIC_SCALE ?? null,
      nullable: r.IS_NULLABLE === 'YES',
      udtName: String(r.DATA_TYPE).toLowerCase(),
    }));
  }

  async getPrimaryKey(schema: string, table: string): Promise<string[]> {
    const req = this.pool.request();
    req.input('schema', msResolveSchema(schema));
    req.input('table', table);
    const res = await req.query(
      `SELECT kcu.COLUMN_NAME
         FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS tc
         JOIN INFORMATION_SCHEMA.KEY_COLUMN_USAGE kcu
           ON tc.CONSTRAINT_NAME = kcu.CONSTRAINT_NAME
          AND tc.TABLE_SCHEMA = kcu.TABLE_SCHEMA
          AND tc.TABLE_NAME = kcu.TABLE_NAME
        WHERE tc.CONSTRAINT_TYPE = 'PRIMARY KEY' AND tc.TABLE_SCHEMA = @schema AND tc.TABLE_NAME = @table
        ORDER BY kcu.ORDINAL_POSITION`,
    );
    return ((res?.recordset ?? []) as any[]).map((r) => r.COLUMN_NAME as string);
  }

  async beginTransaction(): Promise<DestinationTx> {
    const mssql = await this.driver();
    const tx = new mssql.Transaction(this.pool);
    await tx.begin();
    // Keep the savepoint→TRUNCATE→DELETE fallback robust even if a session/server
    // defaults XACT_ABORT ON (which would doom the tx on the first TRUNCATE error).
    await new mssql.Request(tx).query('SET XACT_ABORT OFF');
    return new SqlServerTx(mssql, tx);
  }

  async close(): Promise<void> {
    if (this.pool) {
      try { await this.pool.close(); } catch { /* ignore */ }
      this.pool = null;
    }
  }
}

// ── Oracle ──────────────────────────────────────────────────────────

export function oraQuoteIdent(name: string): string {
  return `"${String(name).replace(/"/g, '""')}"`; // case-sensitive — never fold
}

// Owner resolution: explicit schema as-is (the autofill stores the catalog's
// OWNER, already in its stored case); 'public'/empty → the credential user's
// schema, uppercased (Oracle's default unquoted case).
function oraOwner(schema: string, user?: string): string {
  return (!schema || schema === 'public') ? String(user ?? '').toUpperCase() : schema;
}

function oraQualified(schema: string, table: string, user?: string): string {
  return `${oraQuoteIdent(oraOwner(schema, user))}.${oraQuoteIdent(table)}`;
}

export function oracleBatchSize(batchSize: number | undefined, cols: number): number {
  return Math.max(1, Math.min(batchSize || 1000, 5000, Math.floor(60000 / Math.max(1, cols)))); // 65,535 bind ceiling
}

function oraIsTemporal(meta?: DestColumn): boolean {
  const u = (meta?.udtName || '').toLowerCase();
  return u.startsWith('date') || u.startsWith('timestamp');
}

// dataset_rows.data delivers timestamps/dates as ISO strings; Oracle DATE/TIMESTAMP
// columns want a JS Date (oracledb converts it correctly) rather than an
// NLS-dependent string. Everything else passes through.
function oraCoerce(v: unknown, temporal: boolean): unknown {
  if (v === undefined || v === null) return null;
  if (temporal) { const d = v instanceof Date ? v : new Date(v as any); return Number.isNaN(d.getTime()) ? null : d; }
  return v;
}

// Last-write-wins de-dup by the merge key, BEFORE building a MERGE — Oracle raises
// ORA-30926 if the USING source has duplicate key rows (common in snapshot reads).
function oraDedupByKey(batch: unknown[][], columns: string[], keyCols: string[]): unknown[][] {
  const keyIdx = keyCols.map((k) => columns.indexOf(k));
  if (keyIdx.some((i) => i < 0)) return batch; // a key col isn't written → can't dedup
  const seen = new Map<string, number>();
  const out: unknown[][] = [];
  for (const row of batch) {
    const key = keyIdx.map((i) => String(row[i])).join('');
    const at = seen.get(key);
    if (at !== undefined) out[at] = row;
    else { seen.set(key, out.length); out.push(row); }
  }
  return out;
}

export function normalizeOracleError(err: any): any {
  switch (err?.errorNum) {
    case 12899: { // value too large for column "O"."T"."COL"
      const column = /"[^"]+"\."[^"]+"\."([^"]+)"/.exec(String(err?.message ?? ''))?.[1];
      return shapedPgError('22001', { column }, err);
    }
    case 1438: return shapedPgError('22003', {}, err);                            // value larger than precision
    case 1400: { // cannot insert NULL into ("O"."T"."COL")
      const column = /\."([^"]+)"\s*\)/.exec(String(err?.message ?? ''))?.[1];
      return shapedPgError('23502', { column }, err);
    }
    case 1: {     // unique constraint (OWNER.NAME) violated
      const constraint = /\(([^)]+)\)/.exec(String(err?.message ?? ''))?.[1];
      return shapedPgError('23505', { constraint }, err);
    }
    case 2291: {  // parent key not found (FK on insert)
      const constraint = /\(([^)]+)\)/.exec(String(err?.message ?? ''))?.[1];
      return shapedPgError('23503', { constraint }, err);
    }
    default: return err;
  }
}

class OracleTx implements DestinationTx {
  private released = false;
  constructor(private readonly oracledb: any, private readonly conn: any, private readonly user?: string) {}

  private async safeClose(): Promise<void> {
    try { await this.conn.close(); } catch { /* ignore */ }
  }

  private bindTypes(columns: string[], bindRows: unknown[][], temporal: boolean[]): Array<{ type: any; maxSize?: number }> {
    const ora = this.oracledb;
    return columns.map((_, c) => {
      if (temporal[c]) return { type: ora.DATE };
      let buffer = false, numeric = true, maxLen = 1;
      for (const row of bindRows) {
        const v = row[c];
        if (v == null) continue;
        if (Buffer.isBuffer(v)) { buffer = true; maxLen = Math.max(maxLen, v.length); }
        else if (typeof v === 'number') { /* numeric */ }
        else { numeric = false; maxLen = Math.max(maxLen, String(v).length); }
      }
      if (buffer) return { type: ora.BUFFER, maxSize: Math.max(1, maxLen) };
      if (numeric) return { type: ora.NUMBER };
      return { type: ora.STRING, maxSize: Math.max(1, maxLen) };
    });
  }

  async truncate(schema: string, table: string): Promise<void> {
    const ident = oraQualified(schema, table, this.user);
    // Oracle TRUNCATE is auto-committing DDL → a later INSERT failure would leave
    // the table committed-empty (data loss). DELETE inside the open tx is atomic
    // AND FK-aware.
    try {
      await this.conn.execute(`DELETE FROM ${ident}`, [], { autoCommit: false });
    } catch (err: any) {
      if (err?.errorNum === 2292) { // child record found
        throw new TableExportError(
          'fk_referenced',
          `Can't replace ${ident}: its rows are still referenced by a foreign key. Use the "Merge" export mode to update rows in place — it never deletes, so it won't break the foreign key — or make that foreign key ON DELETE CASCADE.`,
        );
      }
      throw err;
    }
  }

  async insert(schema: string, table: string, columns: string[], rows: unknown[][], batchSize: number, diag?: WriteDiagnostics): Promise<number> {
    if (rows.length === 0) return 0;
    const target = oraQualified(schema, table, this.user);
    const colList = columns.map(oraQuoteIdent).join(', ');
    const placeholders = columns.map((_, i) => `:${i + 1}`).join(', ');
    const sql = `INSERT INTO ${target} (${colList}) VALUES (${placeholders})`;
    const temporal = columns.map((_, c) => oraIsTemporal(diag?.meta[c]));
    const size = oracleBatchSize(batchSize, columns.length);
    let written = 0;
    for (let i = 0; i < rows.length; i += size) {
      const batch = rows.slice(i, i + size);
      const bindRows = batch.map((row) => columns.map((_, c) => oraCoerce(row[c], temporal[c])));
      const bindDefs = this.bindTypes(columns, bindRows, temporal);
      try {
        const res = await this.conn.executeMany(sql, bindRows, { autoCommit: false, bindDefs });
        written += res?.rowsAffected ?? batch.length;
      } catch (err) {
        throw diagnoseBatch(normalizeOracleError(err), diag, columns, batch, i, schema, table);
      }
    }
    return written;
  }

  async upsert(schema: string, table: string, columns: string[], conflictColumns: string[], rows: unknown[][], batchSize: number, diag?: WriteDiagnostics): Promise<number> {
    if (rows.length === 0) return 0;
    const target = oraQualified(schema, table, this.user);
    const updateCols = columns.filter((c) => !conflictColumns.includes(c));
    const temporal = columns.map((_, c) => oraIsTemporal(diag?.meta[c]));
    const onClause = conflictColumns.map((c) => `tgt.${oraQuoteIdent(c)} = src.${oraQuoteIdent(c)}`).join(' AND ');
    // Update only non-key cols (ORA-38104: cols in ON cannot be updated). Keys-only → omit WHEN MATCHED.
    const matchedClause = updateCols.length > 0
      ? `WHEN MATCHED THEN UPDATE SET ${updateCols.map((c) => `tgt.${oraQuoteIdent(c)} = src.${oraQuoteIdent(c)}`).join(', ')} `
      : '';
    const insertCols = columns.map(oraQuoteIdent).join(', ');
    const insertVals = columns.map((c) => `src.${oraQuoteIdent(c)}`).join(', ');
    const size = oracleBatchSize(batchSize, columns.length);
    let written = 0;
    for (let i = 0; i < rows.length; i += size) {
      const batch = oraDedupByKey(rows.slice(i, i + size), columns, conflictColumns);
      const bindRows = batch.map((row) => columns.map((_, c) => oraCoerce(row[c], temporal[c])));
      const types = this.bindTypes(columns, bindRows, temporal);
      const binds: unknown[] = [];
      const selects: string[] = [];
      let p = 0;
      for (const row of bindRows) {
        const cells = columns.map((name, c) => {
          // Explicit per-column bind type so an all-null column in row 0 doesn't
          // make the UNION ALL infer the wrong (incompatible) type.
          binds.push({ val: row[c], type: types[c].type, ...(types[c].maxSize ? { maxSize: types[c].maxSize } : {}) });
          p += 1;
          return `:${p} AS ${oraQuoteIdent(name)}`;
        });
        selects.push(`SELECT ${cells.join(', ')} FROM DUAL`);
      }
      const sql = `MERGE INTO ${target} tgt USING (${selects.join(' UNION ALL ')}) src ON (${onClause}) ${matchedClause}WHEN NOT MATCHED THEN INSERT (${insertCols}) VALUES (${insertVals})`;
      try {
        const res = await this.conn.execute(sql, binds, { autoCommit: false });
        written += res?.rowsAffected ?? batch.length;
      } catch (err: any) {
        if (err?.errorNum === 30926) {
          throw new TableExportError('unique_violation', 'The source data has duplicate rows for the merge key — de-duplicate the source before using Merge mode.');
        }
        throw diagnoseBatch(normalizeOracleError(err), diag, columns, batch, i, schema, table);
      }
    }
    return written;
  }

  async commit(): Promise<void> {
    if (this.released) return;
    this.released = true;
    try { await this.conn.commit(); } finally { await this.safeClose(); }
  }

  async rollback(): Promise<void> {
    if (this.released) return;
    this.released = true;
    try { await this.conn.rollback(); } catch { /* ignore */ } finally { await this.safeClose(); }
  }
}

class OracleDestinationWriter implements DestinationWriter {
  private oracledb: any = null;
  private pool: any = null;
  constructor(private readonly creds: DestinationCredentials) {}

  private get user(): string | undefined { return this.creds.user || this.creds.username; }

  private async withConn(fn: (c: any) => Promise<any>): Promise<any> {
    const c = await this.pool.getConnection();
    try { return await fn(c); } finally { try { await c.close(); } catch { /* ignore */ } }
  }

  async connect(): Promise<void> {
    let oracledb: any;
    try { oracledb = (await import('oracledb')).default; }
    catch { throw new TableExportError('connection_failed', 'Oracle driver is not available'); }
    this.oracledb = oracledb;
    let connectString = this.creds.connectionString;
    if (!connectString) {
      const h = this.creds.host || 'localhost';
      const p = this.creds.port || 1521;
      connectString = this.creds.serviceName ? `${h}:${p}/${this.creds.serviceName}`
        : this.creds.sid ? `(DESCRIPTION=(ADDRESS=(PROTOCOL=TCP)(HOST=${h})(PORT=${p}))(CONNECT_DATA=(SID=${this.creds.sid})))`
        : `${h}:${p}/ORCL`;
    }
    try {
      // Pass autoCommit/outFormat PER execute — never mutate the process-wide
      // oracledb singleton (shared with the tables/preview discovery routes).
      this.pool = await oracledb.createPool({
        user: this.user, password: this.creds.password, connectString,
        poolMin: 0, poolMax: 4, poolTimeout: 30, queueTimeout: 15_000,
      });
      const c = await this.pool.getConnection();
      try { await c.execute('SELECT 1 FROM DUAL'); } finally { await c.close(); }
    } catch (e: any) {
      throw new TableExportError('connection_failed', `Could not connect to the destination: ${e?.message ?? e}`);
    }
  }

  async getColumns(schema: string, table: string): Promise<DestColumn[]> {
    const { oracleTypeToNativeKey } = await import('@/lib/services/oracle/schema');
    const owner = oraOwner(schema, this.user);
    const res = await this.withConn((c) => c.execute(
      `SELECT COLUMN_NAME, DATA_TYPE, DATA_LENGTH, CHAR_LENGTH, DATA_PRECISION, DATA_SCALE, NULLABLE
         FROM ALL_TAB_COLUMNS WHERE OWNER = :owner AND TABLE_NAME = :tbl ORDER BY COLUMN_ID`,
      { owner, tbl: table }, { outFormat: this.oracledb.OUT_FORMAT_OBJECT, autoCommit: false },
    ));
    return ((res?.rows ?? []) as any[]).map((r) => ({
      name: r.COLUMN_NAME as string,
      // Reuse the source's own canonicaliser (handles compound types like
      // 'TIMESTAMP(6)'→'oracle:timestamp', 'LONG RAW'→'oracle:long_raw') so the
      // dest normalises IDENTICALLY to the source sync. Bare DATA_TYPE would diverge.
      type: oracleTypeToNativeKey(r.DATA_TYPE) ?? (r.DATA_TYPE as string),
      maxLength: r.CHAR_LENGTH > 0 ? r.CHAR_LENGTH : null,
      precision: r.DATA_PRECISION ?? null,
      scale: r.DATA_SCALE ?? null,
      nullable: r.NULLABLE === 'Y',
      udtName: String(r.DATA_TYPE).toLowerCase(),
    }));
  }

  async getPrimaryKey(schema: string, table: string): Promise<string[]> {
    const owner = oraOwner(schema, this.user);
    const res = await this.withConn((c) => c.execute(
      `SELECT cc.COLUMN_NAME FROM ALL_CONSTRAINTS c
         JOIN ALL_CONS_COLUMNS cc ON cc.OWNER = c.OWNER AND cc.CONSTRAINT_NAME = c.CONSTRAINT_NAME
        WHERE c.OWNER = :owner AND c.TABLE_NAME = :tbl AND c.CONSTRAINT_TYPE = 'P'
        ORDER BY cc.POSITION`,
      { owner, tbl: table }, { outFormat: this.oracledb.OUT_FORMAT_OBJECT, autoCommit: false },
    ));
    return ((res?.rows ?? []) as any[]).map((r) => r.COLUMN_NAME as string);
  }

  async beginTransaction(): Promise<DestinationTx> {
    let conn: any;
    try { conn = await this.pool.getConnection(); }
    catch (e: any) { throw new TableExportError('connection_failed', `Could not connect to the destination: ${e?.message ?? e}`); }
    return new OracleTx(this.oracledb, conn, this.user);
  }

  async close(): Promise<void> {
    if (this.pool) {
      try { await this.pool.close(0); } catch { /* ignore */ }
      this.pool = null;
    }
  }
}

// ── Azure Cosmos DB (native REST — document store, schemaless) ───────
//
// Cosmos is NoSQL: collections/containers of JSON documents, not relational
// tables. We don't have CData/JDBC (Foundry's path), so this writes via the
// native Cosmos REST API. Only the 3 NON-truncating, insert-mode exports apply
// (full_no_truncate / incremental / incremental_fail_if_not_append) — all have
// truncation:'never' + writeMode:'insert', so truncate()/upsert() are never
// invoked by the engine (they throw defensively if a truncating/merge mode slips
// through). A document write is an UPSERT by `id` (idempotent — re-export
// overwrites rather than duplicating). The dataset must map a column to "id" and
// a column to the container's partition-key field (introspected at getColumns).
const COSMOS_API_VERSION = '2018-12-31';

function cosmosAuthToken(verb: string, resourceType: string, resourceLink: string, dateStr: string, masterKey: string): string {
  const text = `${verb}\n${resourceType}\n${resourceLink}\n${dateStr.toLowerCase()}\n\n`;
  const hmac = crypto.createHmac('sha256', Buffer.from(masterKey, 'base64'));
  hmac.update(Buffer.from(text, 'utf8'));
  return encodeURIComponent(`type=master&ver=1.0&sig=${hmac.digest('base64')}`);
}

class CosmosTx implements DestinationTx {
  constructor(
    private readonly account: string,
    private readonly key: string,
    private readonly database: string,
    /** top-level partition-key field name (path without leading '/'), or '' if none resolved */
    private readonly partitionKeyField: string,
  ) {}

  async truncate(): Promise<void> {
    throw new TableExportError('unsupported_destination', 'Azure Cosmos DB has no TRUNCATE — use a "Full dataset without truncation" or an incremental export mode.');
  }

  // The engine never calls this for Cosmos (the 3 valid modes are writeMode:insert),
  // but guard it: Merge mode would route here.
  async upsert(): Promise<number> {
    throw new TableExportError('unsupported_destination', 'Merge export mode is not available for Azure Cosmos DB — use a Full or incremental mode (writes are upsert-by-id already).');
  }

  private async putDoc(container: string, doc: Record<string, unknown>, pkValue: unknown): Promise<void> {
    const resourceLink = `dbs/${this.database}/colls/${container}`;
    const url = `https://${this.account}.documents.azure.com/${resourceLink}/docs`;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const dateStr = new Date().toUTCString();
      let res: Response;
      try {
        res = await fetch(url, {
          method: 'POST',
          headers: {
            'Authorization': cosmosAuthToken('post', 'docs', resourceLink, dateStr, this.key),
            'x-ms-version': COSMOS_API_VERSION,
            'x-ms-date': dateStr,
            'x-ms-documentdb-partitionkey': JSON.stringify([pkValue ?? null]),
            'x-ms-documentdb-is-upsert': 'True',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(doc),
        });
      } catch (e: any) {
        if (attempt < 4) { await new Promise((r) => setTimeout(r, 500)); continue; } // transient network → retry
        throw new Error(`Cosmos write network error: ${e?.message ?? e}`);
      }
      if (res.ok) return;
      if (res.status === 429 && attempt < 4) { // rate-limited → honour retry-after
        const waitMs = parseInt(res.headers.get('x-ms-retry-after-ms') || '1000', 10);
        await new Promise((r) => setTimeout(r, Math.min(waitMs, 10_000)));
        continue;
      }
      const text = await res.text().catch(() => '');
      if (res.status === 404) throw new TableExportError('table_not_found', `Cosmos container "${container}" not found.`);
      if (res.status === 401 || res.status === 403) throw new TableExportError('connection_failed', `Cosmos auth rejected (${res.status}).`);
      // Generic write failure → plain Error → asTableExportError maps it to `unknown`.
      throw new Error(`Cosmos write failed (${res.status}): ${String(text).slice(0, 200)}`);
    }
    throw new Error('Cosmos write failed after retries (rate limited).');
  }

  async insert(schema: string, table: string, columns: string[], rows: unknown[][], _batchSize: number): Promise<number> {
    if (rows.length === 0) return 0;
    if (!columns.includes('id')) {
      throw new TableExportError('config_invalid', 'Azure Cosmos DB export requires a column mapped to the document "id" field.');
    }
    if (this.partitionKeyField && !columns.includes(this.partitionKeyField)) {
      throw new TableExportError('config_invalid', `Azure Cosmos DB export requires a column mapped to the container's partition-key field "${this.partitionKeyField}".`);
    }
    let written = 0;
    const CONCURRENCY = 16; // Cosmos REST is one-doc-per-request — bounded fan-out, not a bulk API.
    for (let i = 0; i < rows.length; i += CONCURRENCY) {
      const chunk = rows.slice(i, i + CONCURRENCY);
      await Promise.all(chunk.map(async (row) => {
        const doc: Record<string, unknown> = {};
        for (let c = 0; c < columns.length; c += 1) doc[columns[c]] = row[c] === undefined ? null : row[c];
        if (doc.id == null || doc.id === '') {
          throw new TableExportError('not_null_violation', 'The column mapped to "id" has an empty value — Cosmos document ids must be non-empty.', ['id']);
        }
        doc.id = String(doc.id); // Cosmos ids are strings
        const pkValue = this.partitionKeyField ? doc[this.partitionKeyField] : doc.id;
        await this.putDoc(table, doc, pkValue);
        written += 1;
      }));
    }
    return written;
  }

  // Cosmos single-doc writes aren't transactional across documents — there's
  // nothing to commit/roll back. Upserts are idempotent, so a re-run heals a
  // partially-written export.
  async commit(): Promise<void> { /* no-op */ }
  async rollback(): Promise<void> { /* no-op */ }
}

class CosmosDestinationWriter implements DestinationWriter {
  readonly schemaless = true;
  private partitionKeyField = '';
  constructor(private readonly creds: DestinationCredentials) {}

  private get account(): string { return this.creds.account || ''; }
  private get key(): string { return this.creds.key || ''; }
  private get database(): string { return this.creds.database || ''; }

  async connect(): Promise<void> {
    if (!this.account || !this.key || !this.database) {
      throw new TableExportError('connection_failed', 'Azure Cosmos DB requires account, key and database.');
    }
    // Liveness: list collections (cheap, validates auth + database).
    const resourceLink = `dbs/${this.database}`;
    const dateStr = new Date().toUTCString();
    let res: Response;
    try {
      res = await fetch(`https://${this.account}.documents.azure.com/${resourceLink}/colls`, {
        method: 'GET',
        headers: {
          'Authorization': cosmosAuthToken('get', 'colls', resourceLink, dateStr, this.key),
          'x-ms-version': COSMOS_API_VERSION,
          'x-ms-date': dateStr,
        },
      });
    } catch (e: any) {
      // Network/DNS error (e.g. bad account host) — map to a structured error,
      // never let it surface as `unknown` (parity with the relational writers).
      throw new TableExportError('connection_failed', `Could not reach Cosmos DB: ${e?.message ?? e}`);
    }
    if (!res.ok) throw new TableExportError('connection_failed', `Could not connect to Cosmos DB (${res.status}).`);
  }

  // Schemaless: confirm the container exists + cache its partition-key field, then
  // return [] (the engine skips column/type validation for schemaless writers).
  async getColumns(_schema: string, table: string): Promise<DestColumn[]> {
    const resourceLink = `dbs/${this.database}/colls/${table}`;
    const dateStr = new Date().toUTCString();
    let res: Response;
    try {
      res = await fetch(`https://${this.account}.documents.azure.com/${resourceLink}`, {
        method: 'GET',
        headers: {
          'Authorization': cosmosAuthToken('get', 'colls', resourceLink, dateStr, this.key),
          'x-ms-version': COSMOS_API_VERSION,
          'x-ms-date': dateStr,
        },
      });
    } catch (e: any) {
      throw new TableExportError('connection_failed', `Could not reach Cosmos DB: ${e?.message ?? e}`);
    }
    if (res.status === 404) throw new TableExportError('table_not_found', `Cosmos container "${table}" does not exist in database "${this.database}".`);
    if (!res.ok) throw new TableExportError('connection_failed', `Could not read Cosmos container "${table}" (${res.status}).`);
    const meta: any = await res.json().catch(() => ({}));
    const path: string = meta?.partitionKey?.paths?.[0] || '';
    // Top-level partition keys only ('/field'); nested paths are out of scope.
    this.partitionKeyField = /^\/[^/]+$/.test(path) ? path.slice(1) : '';
    return [];
  }

  // Not used (no upsert/merge mode for Cosmos), but the contract requires it.
  async getPrimaryKey(): Promise<string[]> { return ['id']; }

  async beginTransaction(): Promise<DestinationTx> {
    return new CosmosTx(this.account, this.key, this.database, this.partitionKeyField);
  }

  async close(): Promise<void> { /* HTTP — nothing to close (undici pools transparently) */ }
}

// ── AWS DynamoDB (native SDK — key-value/document store, schemaless) ──
//
// DynamoDB is NoSQL: items are addressed by a partition key (+ optional sort
// key) and otherwise carry dynamic, per-item attributes. Like Cosmos we don't
// go through CData/JDBC (Foundry's path) — we write via the AWS SDK. Only the 3
// NON-truncating, insert-mode exports apply (full_no_truncate / incremental /
// incremental_fail_if_not_append — all truncation:'never' + writeMode:'insert'),
// so truncate()/upsert() are never invoked by the engine (they throw defensively
// if a truncating/merge mode slips through). A PutItem is a native UPSERT by
// primary key (idempotent — re-export overwrites rather than duplicating). The
// dataset must map a column to the table's partition key (and sort key, if the
// table has one), which we introspect via DescribeTable at getColumns.

function ddbError(e: any): TableExportError {
  const name: string = e?.name || e?.__type || e?.code || '';
  const msg: string = e?.message ?? String(e);
  if (name.includes('ResourceNotFoundException')) {
    return new TableExportError('table_not_found', 'DynamoDB table not found.');
  }
  if (
    name.includes('UnrecognizedClientException') ||
    name.includes('InvalidSignatureException') ||
    name.includes('AccessDenied') ||
    /security token|credential|signature/i.test(msg)
  ) {
    return new TableExportError('connection_failed', `DynamoDB auth rejected: ${msg}`);
  }
  if (name.includes('ValidationException')) {
    // Key/type problems (e.g. wrong key type, item too large) — config-level.
    return new TableExportError('config_invalid', `DynamoDB rejected the write: ${msg}`);
  }
  return new TableExportError('connection_failed', `DynamoDB error: ${msg}`);
}

class DynamoDbTx implements DestinationTx {
  constructor(
    private readonly doc: any,               // DynamoDBDocumentClient
    private readonly BatchWriteCommand: any, // @aws-sdk/lib-dynamodb command ctor
    private readonly hashKey: string,        // partition-key attribute name
    private readonly rangeKey: string,       // sort-key attribute name, or '' if none
  ) {}

  async truncate(): Promise<void> {
    throw new TableExportError('unsupported_destination', 'AWS DynamoDB has no TRUNCATE — use a "Full dataset without truncation" or an incremental export mode.');
  }

  // The engine never calls this for DynamoDB (the 3 valid modes are writeMode:insert),
  // but guard it: Merge mode would route here.
  async upsert(): Promise<number> {
    throw new TableExportError('unsupported_destination', 'Merge export mode is not available for AWS DynamoDB — use a Full or incremental mode (PutItem is upsert-by-key already).');
  }

  async insert(_schema: string, table: string, columns: string[], rows: unknown[][], _batchSize: number): Promise<number> {
    if (rows.length === 0) return 0;
    if (!columns.includes(this.hashKey)) {
      throw new TableExportError('config_invalid', `AWS DynamoDB export requires a column mapped to the table's partition key "${this.hashKey}".`);
    }
    if (this.rangeKey && !columns.includes(this.rangeKey)) {
      throw new TableExportError('config_invalid', `AWS DynamoDB export requires a column mapped to the table's sort key "${this.rangeKey}".`);
    }

    // Build plain JS items (the DocumentClient marshals them). Validate that the
    // key attributes are present and non-empty — DynamoDB rejects an item that's
    // missing a key, and an empty/null key can't address an item.
    const items = rows.map((row): Record<string, unknown> => {
      const item: Record<string, unknown> = {};
      for (let c = 0; c < columns.length; c += 1) {
        if (row[c] !== undefined) item[columns[c]] = row[c];
      }
      const hv = item[this.hashKey];
      if (hv == null || hv === '') {
        throw new TableExportError('not_null_violation', `The column mapped to the partition key "${this.hashKey}" has an empty value — DynamoDB keys must be non-empty.`, [this.hashKey]);
      }
      if (this.rangeKey) {
        const rv = item[this.rangeKey];
        if (rv == null || rv === '') {
          throw new TableExportError('not_null_violation', `The column mapped to the sort key "${this.rangeKey}" has an empty value — DynamoDB keys must be non-empty.`, [this.rangeKey]);
        }
      }
      return item;
    });

    let written = 0;
    // BatchWriteItem caps at 25 items/request AND rejects a batch that contains
    // two items with the same key, so de-dupe per chunk (last-wins — matches the
    // idempotent upsert) before writing. Unprocessed items (throttling) are
    // retried with backoff.
    const CHUNK = 25;
    for (let i = 0; i < items.length; i += CHUNK) {
      const byKey = new Map<string, Record<string, unknown>>();
      for (const it of items.slice(i, i + CHUNK)) {
        const k = this.rangeKey
          ? `${String(it[this.hashKey])} ${String(it[this.rangeKey])}`
          : String(it[this.hashKey]);
        byKey.set(k, it); // last-wins
      }
      let pending = [...byKey.values()].map((it) => ({ PutRequest: { Item: it } }));
      const batchCount = pending.length;
      for (let attempt = 0; attempt < 5 && pending.length > 0; attempt += 1) {
        let res: any;
        try {
          res = await this.doc.send(new this.BatchWriteCommand({ RequestItems: { [table]: pending } }));
        } catch (e) {
          throw ddbError(e);
        }
        pending = res?.UnprocessedItems?.[table] ?? [];
        if (pending.length > 0) await new Promise((r) => setTimeout(r, Math.min(100 * 2 ** attempt, 2000)));
      }
      if (pending.length > 0) {
        throw new TableExportError('connection_failed', 'DynamoDB did not accept all items after retries (throttling).');
      }
      written += batchCount;
    }
    return written;
  }

  // DynamoDB item writes aren't transactional across batches — there's nothing to
  // commit/roll back. PutItem is idempotent, so a re-run heals a partial export.
  async commit(): Promise<void> { /* no-op */ }
  async rollback(): Promise<void> { /* no-op */ }
}

class DynamoDbDestinationWriter implements DestinationWriter {
  readonly schemaless = true;
  private core: any = null; // @aws-sdk/client-dynamodb
  private lib: any = null;  // @aws-sdk/lib-dynamodb
  private client: any = null;
  private docClient: any = null;
  private hashKey = '';
  private rangeKey = '';
  constructor(private readonly creds: DestinationCredentials) {}

  private get region(): string { return this.creds.region || 'us-east-1'; }

  async connect(): Promise<void> {
    if (!this.creds.accessKeyId || !this.creds.secretAccessKey) {
      throw new TableExportError('connection_failed', 'AWS DynamoDB requires an access key id and secret access key.');
    }
    try {
      this.core = await import('@aws-sdk/client-dynamodb');
      this.lib = await import('@aws-sdk/lib-dynamodb');
    } catch {
      throw new TableExportError('unsupported_destination', 'AWS DynamoDB SDK is not installed (@aws-sdk/client-dynamodb, @aws-sdk/lib-dynamodb).');
    }
    this.client = new this.core.DynamoDBClient({
      region: this.region,
      credentials: {
        accessKeyId: this.creds.accessKeyId,
        secretAccessKey: this.creds.secretAccessKey,
        ...(this.creds.sessionToken ? { sessionToken: this.creds.sessionToken } : {}),
      },
    });
    // removeUndefinedValues so a sparse row doesn't fail marshalling.
    this.docClient = this.lib.DynamoDBDocumentClient.from(this.client, { marshallOptions: { removeUndefinedValues: true } });
    // Liveness: a cheap ListTables validates the credentials + region.
    try {
      await this.client.send(new this.core.ListTablesCommand({ Limit: 1 }));
    } catch (e) {
      throw ddbError(e);
    }
  }

  // Schemaless: confirm the table exists + cache its key schema (partition + sort
  // key), then return [] (the engine skips column/type validation for schemaless
  // writers). insert() enforces that the key attributes are mapped.
  async getColumns(_schema: string, table: string): Promise<DestColumn[]> {
    if (!this.client || !this.core) throw new TableExportError('connection_failed', 'DynamoDB connection not established.');
    let res: any;
    try {
      res = await this.client.send(new this.core.DescribeTableCommand({ TableName: table }));
    } catch (e) {
      throw ddbError(e);
    }
    const keySchema: { AttributeName: string; KeyType: string }[] = res?.Table?.KeySchema ?? [];
    const hash = keySchema.find((k) => k.KeyType === 'HASH');
    const range = keySchema.find((k) => k.KeyType === 'RANGE');
    if (!hash) throw new TableExportError('table_not_found', `DynamoDB table "${table}" has no partition key (or does not exist).`);
    this.hashKey = hash.AttributeName;
    this.rangeKey = range?.AttributeName ?? '';
    return [];
  }

  // Not used (no upsert/merge mode for DynamoDB), but the contract requires it.
  async getPrimaryKey(): Promise<string[]> {
    return this.rangeKey ? [this.hashKey, this.rangeKey] : [this.hashKey];
  }

  async beginTransaction(): Promise<DestinationTx> {
    return new DynamoDbTx(this.docClient, this.lib.BatchWriteCommand, this.hashKey, this.rangeKey);
  }

  async close(): Promise<void> {
    try { this.docClient?.destroy?.(); } catch { /* ignore */ }
    try { this.client?.destroy?.(); } catch { /* ignore */ }
  }
}

// ── Microsoft Excel (Graph Workbook API — .xlsx file, schemaless) ────
//
// Excel isn't a database — it's a file. Our connector is Microsoft Graph
// (OneDrive/SharePoint), not CData/JDBC, so we write rows straight into a
// worksheet via the Graph workbook range API. Only the 3 NON-truncating,
// insert-mode exports apply (Excel has no primary key, no upsert, no
// transactions, and a "truncate" means rewriting the file) — so truncate()/
// upsert() throw defensively and insert() APPENDS rows after the worksheet's
// used range, in the dataset's column order. A fresh/empty sheet gets a header
// row first; a missing sheet is created (CData parity). The destination "table"
// is the worksheet, addressed as "{workbookId}:{worksheetName}" — the exact
// format the Explore picker + the Excel source already produce. Auth (Graph
// token) and the optional driveId come from the source credential. NOTE: Excel
// has no dedup, so a full (snapshot) export re-appends the whole dataset each
// run — exactly like CData's Append mode (documented in the UI mode copy).
const GRAPH_BASE = 'https://graph.microsoft.com/v1.0';
const EXCEL_MAX_ROWS = 1_048_576;

// 1→A, 26→Z, 27→AA … (the executor's String.fromCharCode trick breaks past Z).
function excelColLetter(n: number): string {
  let s = '';
  let k = n;
  while (k > 0) { const r = (k - 1) % 26; s = String.fromCharCode(65 + r) + s; k = Math.floor((k - 1) / 26); }
  return s || 'A';
}

async function excelToken(creds: DestinationCredentials): Promise<string> {
  if (creds.accessToken) return creds.accessToken;
  const clientId = creds.clientId;
  const clientSecret = creds.clientSecret;
  const tenantId = creds.tenantId || 'common';
  if (!clientId || !clientSecret) {
    throw new TableExportError('connection_failed', 'Microsoft Excel requires an access token, or a clientId + clientSecret (+ tenantId) to obtain one.');
  }
  let res: Response;
  try {
    res = await fetch(`https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        scope: 'https://graph.microsoft.com/.default',
        grant_type: 'client_credentials',
      }).toString(),
    });
  } catch (e: any) {
    throw new TableExportError('connection_failed', `Could not reach the Microsoft identity platform: ${e?.message ?? e}`);
  }
  if (!res.ok) throw new TableExportError('connection_failed', `Microsoft Excel auth failed (${res.status}).`);
  const data: any = await res.json().catch(() => ({}));
  if (!data.access_token) throw new TableExportError('connection_failed', 'Microsoft Excel auth returned no access token.');
  return data.access_token as string;
}

class ExcelTx implements DestinationTx {
  private initialized = false;
  private nextRow = 1;        // 1-based worksheet row to write next
  private headerWritten = false;
  constructor(
    private readonly token: string,
    private readonly driveBase: string, // '/me/drive' or '/drives/{id}'
    private readonly workbookId: string,
    private readonly sheetName: string,
    private sheetExists: boolean,
  ) {}

  async truncate(): Promise<void> {
    throw new TableExportError('unsupported_destination', 'Microsoft Excel has no TRUNCATE — use a "Full dataset without truncation" or an incremental export mode.');
  }

  // The engine never calls this for Excel (the 3 valid modes are writeMode:insert),
  // but guard it: Merge mode would route here. Excel has no primary key.
  async upsert(): Promise<number> {
    throw new TableExportError('unsupported_destination', 'Merge export mode is not available for Microsoft Excel — it has no primary key. Use a Full or incremental mode (rows are appended).');
  }

  private wsPath(): string {
    return `${GRAPH_BASE}${this.driveBase}/items/${encodeURIComponent(this.workbookId)}/workbook/worksheets('${encodeURIComponent(this.sheetName)}')`;
  }

  private async graph(method: string, url: string, body?: unknown): Promise<any> {
    let res: Response;
    try {
      res = await fetch(url, {
        method,
        headers: { 'Authorization': `Bearer ${this.token}`, 'Content-Type': 'application/json' },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
    } catch (e: any) {
      throw new TableExportError('connection_failed', `Could not reach Microsoft Graph: ${e?.message ?? e}`);
    }
    if (res.status === 401 || res.status === 403) throw new TableExportError('connection_failed', `Microsoft Graph auth rejected (${res.status}).`);
    if (res.status === 404) throw new TableExportError('table_not_found', 'Excel workbook or worksheet not found.');
    if (res.status === 429) { // throttled → honour Retry-After, single retry
      const wait = parseInt(res.headers.get('retry-after') || '2', 10);
      await new Promise((r) => setTimeout(r, Math.min((wait || 2) * 1000, 10_000)));
      return this.graph(method, url, body);
    }
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`Excel write failed (${res.status}): ${String(txt).slice(0, 200)}`);
    }
    return res.json().catch(() => ({}));
  }

  // Resolve where to start writing: create the sheet if missing (→ row 1, needs a
  // header), else append after the used range. usedRange on an empty sheet reports
  // rowCount 1 (a phantom A1), so rowCount<=1 is treated as "empty → write header".
  private async ensureInitialized(): Promise<void> {
    if (this.initialized) return;
    if (!this.sheetExists) {
      await this.graph('POST', `${GRAPH_BASE}${this.driveBase}/items/${encodeURIComponent(this.workbookId)}/workbook/worksheets/add`, { name: this.sheetName });
      this.sheetExists = true;
      this.nextRow = 1;
      this.headerWritten = false;
    } else {
      const used = await this.graph('GET', `${this.wsPath()}/usedRange?$select=rowCount,address`);
      const rowCount: number = used?.rowCount ?? 0;
      if (rowCount > 1) { this.nextRow = rowCount + 1; this.headerWritten = true; }
      else { this.nextRow = 1; this.headerWritten = false; }
    }
    this.initialized = true;
  }

  async insert(_schema: string, _table: string, columns: string[], rows: unknown[][], _batchSize: number): Promise<number> {
    if (rows.length === 0) return 0;
    await this.ensureInitialized();

    const out: unknown[][] = [];
    if (!this.headerWritten) { out.push([...columns]); this.headerWritten = true; }
    for (const r of rows) out.push(columns.map((_, i) => (r[i] === undefined ? null : r[i])));

    if (this.nextRow + out.length - 1 > EXCEL_MAX_ROWS) {
      throw new TableExportError('value_too_long', `Export exceeds the Excel worksheet limit of ${EXCEL_MAX_ROWS.toLocaleString()} rows.`);
    }

    const lastCol = excelColLetter(columns.length);
    const CHUNK = 2000; // bounded Graph range writes (mirrors the polling reader's page size)
    for (let i = 0; i < out.length; i += CHUNK) {
      const slice = out.slice(i, i + CHUNK);
      const start = this.nextRow + i;
      const end = start + slice.length - 1;
      await this.graph('PATCH', `${this.wsPath()}/range(address='A${start}:${lastCol}${end}')`, { values: slice });
    }
    this.nextRow += out.length;
    return rows.length; // data rows exported (excludes any header row we prepended)
  }

  // Graph range writes aren't transactional — nothing to commit/roll back. The
  // append is idempotent only across full re-runs of a snapshot; incremental
  // modes advance the watermark so a re-run resumes rather than duplicating.
  async commit(): Promise<void> { /* no-op */ }
  async rollback(): Promise<void> { /* no-op */ }
}

class ExcelDestinationWriter implements DestinationWriter {
  readonly schemaless = true;
  private token = '';
  private driveBase = '/me/drive';
  private workbookId = '';
  private sheetName = '';
  private sheetExists = false;
  constructor(private readonly creds: DestinationCredentials) {}

  async connect(): Promise<void> {
    this.token = await excelToken(this.creds);
    this.driveBase = this.creds.driveId ? `/drives/${encodeURIComponent(this.creds.driveId)}` : '/me/drive';
  }

  // Schemaless: parse "{workbookId}:{worksheetName}", confirm the workbook exists
  // and cache whether the sheet is already there (so beginTransaction can create
  // it on first write), then return [] (the engine skips column/type validation).
  async getColumns(_schema: string, table: string): Promise<DestColumn[]> {
    const idx = table.indexOf(':');
    if (idx < 1 || idx >= table.length - 1) {
      throw new TableExportError('config_invalid', 'Microsoft Excel export needs a workbook + worksheet — use "Explore & autofill" to pick the destination sheet (stored as "workbookId:worksheet").');
    }
    this.workbookId = table.slice(0, idx);
    this.sheetName = table.slice(idx + 1);
    let res: Response;
    try {
      res = await fetch(`${GRAPH_BASE}${this.driveBase}/items/${encodeURIComponent(this.workbookId)}/workbook/worksheets?$select=name`, {
        headers: { 'Authorization': `Bearer ${this.token}` },
      });
    } catch (e: any) {
      throw new TableExportError('connection_failed', `Could not reach Microsoft Graph: ${e?.message ?? e}`);
    }
    if (res.status === 404) throw new TableExportError('table_not_found', `Excel workbook "${this.workbookId}" not found.`);
    if (res.status === 401 || res.status === 403) throw new TableExportError('connection_failed', `Microsoft Graph auth rejected (${res.status}).`);
    if (!res.ok) throw new TableExportError('connection_failed', `Could not read the Excel workbook (${res.status}).`);
    const body: any = await res.json().catch(() => ({}));
    const names: string[] = Array.isArray(body?.value) ? body.value.map((w: any) => w?.name) : [];
    this.sheetExists = names.includes(this.sheetName);
    return [];
  }

  // Excel has no primary key, so Merge mode is unsupported (guarded in insert/upsert).
  async getPrimaryKey(): Promise<string[]> { return []; }

  async beginTransaction(): Promise<DestinationTx> {
    return new ExcelTx(this.token, this.driveBase, this.workbookId, this.sheetName, this.sheetExists);
  }

  async close(): Promise<void> { /* HTTP — nothing to close */ }
}

// ── Apache HBase (native REST / Stargate gateway — wide-column, schemaless) ──
//
// HBase is a wide-column NoSQL store: rows are addressed by a row key, and cells
// are grouped into column families and addressed as "family:qualifier", with
// dynamic per-row qualifiers (no fixed table schema). We don't have the CData
// JDBC driver (Foundry's path) in this Node runtime — the source already talks to
// the HBase REST gateway (Stargate) — so this writes via that same REST API. Only
// the 3 NON-truncating, insert-mode exports apply (full_no_truncate / incremental
// / incremental_fail_if_not_append — all truncation:'never' + writeMode:'insert'),
// so truncate()/upsert() are never invoked by the engine (they throw defensively
// if a truncating/merge mode slips through). A cell write is an UPSERT by (row
// key, family:qualifier) — idempotent, so a re-export overwrites rather than
// duplicating. The dataset must map one column to the row key (a destination
// column named "rowkey"/"row_key"/"row"/"key"); every other mapped column is
// written as a "family:qualifier" cell (a bare name is placed into the table's
// first declared column family). Host/port + Basic auth come from the source
// credential. The HBase namespace is the destination schema ("ns:table" in the
// table field also works); the UI "database" field is parity-only (ignored here,
// like DynamoDB's region-from-credential).

// Reserved destination-column names that designate the HBase row key.
const HBASE_ROW_KEY_NAMES = new Set(['rowkey', 'row_key', 'row', 'key']);
function isHbaseRowKey(name: string): boolean {
  return HBASE_ROW_KEY_NAMES.has(String(name).trim().toLowerCase());
}

// "ns:table" is used verbatim; otherwise a non-default namespace from `schema`
// is prefixed. 'default'/'public'/'' all mean the default namespace (just table).
function hbaseTablePath(schema: string, table: string): string {
  const t = String(table || '').trim();
  if (t.includes(':')) return t;
  const ns = String(schema || '').trim();
  if (ns && !['default', 'public'].includes(ns.toLowerCase())) return `${ns}:${t}`;
  return t;
}

function hbaseB64(s: string): string { return Buffer.from(s, 'utf8').toString('base64'); }

// Apache HBase is reached through a relational (CData/JDBC) contract in Foundry,
// whose supported column types are the scalar JDBC ones — DECIMAL, BIGINT, BINARY,
// BOOLEAN, SMALLINT, DATE, DOUBLE, FLOAT, INTEGER, VARCHAR, TIMESTAMP. Array, Map
// and Struct (our Array/Map/Object) — plus our other non-scalar base types — have
// no JDBC cell representation and fail the export, matching Foundry's documented
// behaviour. NOTE: BINARY *is* supported (HBase is byte-native), unlike the
// generic relational unsupported-set, so it's deliberately excluded here. These
// are canonical base-type names (normalizeDbType output).
const HBASE_UNSUPPORTED_SOURCE_TYPES: ReadonlySet<string> = new Set([
  'Object', 'Array', 'Map', 'Vector', 'Geometry', 'Geohash',
  'GeoPoint', 'TimeSeries', 'Attachment', 'MediaReference', 'Media',
]);

class HbaseTx implements DestinationTx {
  constructor(
    private readonly baseUrl: string,
    private readonly headers: Record<string, string>,
    /** column families declared on the table — used to place bare-named cells. */
    private readonly families: string[],
  ) {}

  async truncate(): Promise<void> {
    throw new TableExportError('unsupported_destination', 'Apache HBase has no relational TRUNCATE — use a "Full dataset without truncation" or an incremental export mode.');
  }

  // The engine never calls this for HBase (the 3 valid modes are writeMode:insert),
  // but guard it: Merge mode would route here. A cell write is already upsert-by-key.
  async upsert(): Promise<number> {
    throw new TableExportError('unsupported_destination', 'Merge export mode is not available for Apache HBase — a cell write is upsert-by-(row key, column) already; use a Full or incremental mode.');
  }

  // Map a mapped destination column to its HBase cell column ("family:qualifier").
  // A name already containing ':' is used verbatim; a bare name lands in the
  // table's first declared column family (or "cf" if none was introspected).
  private cellColumn(dest: string): string {
    if (dest.includes(':')) return dest;
    const family = this.families[0] || 'cf';
    return `${family}:${dest}`;
  }

  async insert(schema: string, table: string, columns: string[], rows: unknown[][], batchSize: number): Promise<number> {
    if (rows.length === 0) return 0;
    const keyIdx = columns.findIndex(isHbaseRowKey);
    if (keyIdx < 0) {
      throw new TableExportError('config_invalid', 'Apache HBase export requires a column mapped to the row key — name the destination column "rowkey".');
    }
    const path = hbaseTablePath(schema, table);
    const writeHeaders = { ...this.headers, 'Content-Type': 'application/json' };

    // Bound the rows per REST request (each row carries up to columns.length-1
    // cells). The URL row key is a placeholder — the authoritative keys are in the
    // body; we pass the first row's key so a single-row batch matches exactly.
    const CHUNK = Math.max(1, Math.min(batchSize || 1000, 1000));
    let written = 0;
    for (let i = 0; i < rows.length; i += CHUNK) {
      const slice = rows.slice(i, i + CHUNK);
      const Row = slice.map((row) => {
        const rk = row[keyIdx];
        if (rk == null || rk === '') {
          throw new TableExportError('not_null_violation', 'The column mapped to the HBase row key has an empty value — row keys must be non-empty.', [columns[keyIdx]]);
        }
        const Cell: { column: string; ['$']: string }[] = [];
        for (let c = 0; c < columns.length; c += 1) {
          if (c === keyIdx) continue;
          const v = row[c];
          if (v === undefined || v === null) continue; // HBase stores no nulls — skip absent cells
          Cell.push({ column: hbaseB64(this.cellColumn(columns[c])), $: hbaseB64(typeof v === 'string' ? v : String(v)) });
        }
        return { key: hbaseB64(String(rk)), Cell };
      });
      const urlKey = encodeURIComponent(String(slice[0][keyIdx]));
      let res: Response;
      try {
        res = await fetch(`${this.baseUrl}/${encodeURI(path)}/${urlKey}`, {
          method: 'PUT', headers: writeHeaders, body: JSON.stringify({ Row }),
        });
      } catch (e: any) {
        throw new TableExportError('connection_failed', `HBase write network error: ${e?.message ?? e}`);
      }
      if (!res.ok) {
        if (res.status === 401 || res.status === 403) throw new TableExportError('connection_failed', `HBase REST auth rejected (${res.status}).`);
        if (res.status === 404) throw new TableExportError('table_not_found', `HBase table "${path}" not found.`);
        const txt = await res.text().catch(() => '');
        // 400 = a malformed write (e.g. an unknown column family) → config-level so
        // the user can fix the mapping; other non-2xx → generic (→ `unknown`).
        if (res.status === 400) throw new TableExportError('config_invalid', `HBase rejected the write (400): ${String(txt).slice(0, 200)}`);
        throw new Error(`HBase write failed (${res.status}): ${String(txt).slice(0, 200)}`);
      }
      written += slice.length;
    }
    return written;
  }

  // HBase REST puts aren't transactional across rows — nothing to commit/roll
  // back. Cell writes are idempotent by (row key, column), so a re-run heals a
  // partially-written export.
  async commit(): Promise<void> { /* no-op */ }
  async rollback(): Promise<void> { /* no-op */ }
}

class HbaseDestinationWriter implements DestinationWriter {
  readonly schemaless = true;
  // Schemaless at the destination (no fixed columns), but type-constrained at the
  // source: the engine rejects non-scalar source columns per Foundry's HBase
  // CData/JDBC contract (see HBASE_UNSUPPORTED_SOURCE_TYPES).
  readonly unsupportedSourceTypes = HBASE_UNSUPPORTED_SOURCE_TYPES;
  private baseUrl = '';
  private headers: Record<string, string> = {};
  private families: string[] = [];
  constructor(private readonly creds: DestinationCredentials) {}

  private buildBase(): string {
    let base = String(this.creds.server || this.creds.host || '').trim().replace(/\/+$/, '');
    if (!base) throw new TableExportError('connection_failed', 'Apache HBase requires a REST gateway server URL.');
    if (!/^https?:\/\//i.test(base)) base = `http://${base}`;
    const u = new URL(base);
    if (this.creds.port) u.port = String(this.creds.port);
    return u.toString().replace(/\/+$/, '');
  }

  async connect(): Promise<void> {
    this.baseUrl = this.buildBase();
    this.headers = { Accept: 'application/json' };
    const scheme = this.creds.authScheme || 'Basic';
    const user = this.creds.user || this.creds.username || '';
    if (scheme === 'Basic' && user) {
      this.headers.Authorization = 'Basic ' + Buffer.from(`${user}:${this.creds.password || ''}`).toString('base64');
    }
    // Liveness: the REST gateway version endpoint (cheap, validates reachability
    // + auth — the same probe the connect/test route uses).
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}/version/cluster`, { headers: this.headers });
    } catch (e: any) {
      throw new TableExportError('connection_failed', `Could not reach the HBase REST gateway: ${e?.message ?? e}`);
    }
    if (res.status === 401 || res.status === 403) throw new TableExportError('connection_failed', `HBase REST auth rejected (${res.status}).`);
    if (!res.ok) throw new TableExportError('connection_failed', `Could not connect to the HBase REST gateway (${res.status}).`);
  }

  // Schemaless: confirm the table exists + cache its column families (so insert()
  // can place bare-named cells into a default family), then return [] (the engine
  // skips column/type validation for schemaless writers).
  async getColumns(schema: string, table: string): Promise<DestColumn[]> {
    const path = hbaseTablePath(schema, table);
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}/${encodeURI(path)}/schema`, { headers: this.headers });
    } catch (e: any) {
      throw new TableExportError('connection_failed', `Could not reach the HBase REST gateway: ${e?.message ?? e}`);
    }
    if (res.status === 404) throw new TableExportError('table_not_found', `HBase table "${path}" does not exist.`);
    if (res.status === 401 || res.status === 403) throw new TableExportError('connection_failed', `HBase REST auth rejected (${res.status}).`);
    if (!res.ok) throw new TableExportError('connection_failed', `Could not read the HBase table schema for "${path}" (${res.status}).`);
    const meta: any = await res.json().catch(() => ({}));
    this.families = Array.isArray(meta?.ColumnSchema)
      ? meta.ColumnSchema.map((c: any) => String(c?.name || '')).filter(Boolean)
      : [];
    return [];
  }

  // HBase keys on the row key — there's no SQL primary key. Merge mode is unsupported.
  async getPrimaryKey(): Promise<string[]> { return []; }

  async beginTransaction(): Promise<DestinationTx> {
    return new HbaseTx(this.baseUrl, this.headers, this.families);
  }

  async close(): Promise<void> { /* HTTP — nothing to close (undici pools transparently) */ }
}

// ── Factory ─────────────────────────────────────────────────────────

const SERVICE_LABEL: Record<string, string> = {
  postgresql: 'PostgreSQL',
  mysql: 'MySQL',
  sqlserver: 'SQL Server',
  oracle: 'Oracle',
  azure: 'Azure Cosmos DB',
  dynamodb: 'AWS DynamoDB',
  excel: 'Microsoft Excel',
  hbase: 'Apache HBase',
};

export function createDestinationWriter(service: string, creds: DestinationCredentials): DestinationWriter {
  switch (service) {
    case 'postgresql':
      return new PostgresDestinationWriter(creds);
    case 'mysql':
      return new MysqlDestinationWriter(creds);
    case 'sqlserver':
      return new SqlServerDestinationWriter(creds);
    case 'oracle':
      return new OracleDestinationWriter(creds);
    case 'azure':
      return new CosmosDestinationWriter(creds);
    case 'dynamodb':
      return new DynamoDbDestinationWriter(creds);
    case 'excel':
      return new ExcelDestinationWriter(creds);
    case 'hbase':
      return new HbaseDestinationWriter(creds);
    default:
      throw new TableExportError(
        'unsupported_destination',
        `Table export to ${SERVICE_LABEL[service] || service} is not supported yet — only PostgreSQL destinations are available.`,
      );
  }
}
