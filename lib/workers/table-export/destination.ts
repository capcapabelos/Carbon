// lib/workers/table-export/destination.ts
// The WRITE side of the export engine. The polling adapters are SELECT-only,
// so the engine connects to the destination database directly (with the same
// decrypted source credential) and runs introspection + a single atomic
// transaction (TRUNCATE + batched INSERT, all-or-nothing). PostgreSQL is
// implemented here; other relational destinations throw a typed
// `unsupported_destination` until their writers land.

import { TableExportError } from './errors';

export interface DestColumn {
  name: string;
  type: string;
}

export interface DestinationCredentials {
  host: string;
  port?: number;
  user?: string;
  username?: string;
  password?: string;
  database?: string;
  ssl?: boolean | Record<string, unknown>;
}

/** A bound write transaction. truncate + insert run on a single connection
 *  inside BEGIN/COMMIT so a mid-export failure rolls back cleanly (the
 *  destination is never left truncated + partially written). */
export interface DestinationTx {
  truncate(schema: string, table: string): Promise<void>;
  insert(schema: string, table: string, columns: string[], rows: unknown[][], batchSize: number): Promise<number>;
  commit(): Promise<void>;
  rollback(): Promise<void>;
}

export interface DestinationWriter {
  connect(): Promise<void>;
  /** Existing columns of the destination table. Empty array ⇒ table not found. */
  getColumns(schema: string, table: string): Promise<DestColumn[]>;
  beginTransaction(): Promise<DestinationTx>;
  close(): Promise<void>;
}

// ── PostgreSQL ──────────────────────────────────────────────────────

function pgQuoteIdent(name: string): string {
  return `"${String(name).replace(/"/g, '""')}"`;
}

class PostgresTx implements DestinationTx {
  constructor(private readonly client: any) {}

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
      await this.client.query(`DELETE FROM ${ident}`);
      await this.client.query('RELEASE SAVEPOINT export_clear');
    }
  }

  async insert(schema: string, table: string, columns: string[], rows: unknown[][], batchSize: number): Promise<number> {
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
      const res = await this.client.query(sql, params);
      written += res.rowCount ?? batch.length;
    }
    return written;
  }

  async commit(): Promise<void> {
    try { await this.client.query('COMMIT'); }
    finally { this.client.release(); }
  }

  async rollback(): Promise<void> {
    try { await this.client.query('ROLLBACK'); }
    catch { /* ignore */ }
    finally { this.client.release(); }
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
      `SELECT column_name, data_type
         FROM information_schema.columns
        WHERE table_schema = $1 AND table_name = $2
        ORDER BY ordinal_position`,
      [schema, table],
    );
    return (rows ?? []).map((r: any) => ({ name: r.column_name as string, type: r.data_type as string }));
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

// ── Factory ─────────────────────────────────────────────────────────

const SERVICE_LABEL: Record<string, string> = {
  postgresql: 'PostgreSQL',
  mysql: 'MySQL',
  sqlserver: 'SQL Server',
  oracle: 'Oracle',
};

export function createDestinationWriter(service: string, creds: DestinationCredentials): DestinationWriter {
  switch (service) {
    case 'postgresql':
      return new PostgresDestinationWriter(creds);
    default:
      throw new TableExportError(
        'unsupported_destination',
        `Table export to ${SERVICE_LABEL[service] || service} is not supported yet — only PostgreSQL destinations are available.`,
      );
  }
}
