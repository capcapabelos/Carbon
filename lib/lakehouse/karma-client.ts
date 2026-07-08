// lib/lakehouse/karma-client.ts
// ═══════════════════════════════════════════════════════════════════
// HTTP client for the **Karma SQL engine** — our native executor
// (`crates/karma-sql`, `KarmaSession::run`) exposed as a service. This is the
// Build-5 transport for the seam swap: the SQL Editor route hands Karma a resolved
// query; Karma binds it to the Substrait contract and executes over the Iceberg
// warehouse (R2 + Lakekeeper) with zone-map/bloom pruning — the native replacement
// for the Postgres CTE-over-`dataset_rows` shim (`lib/warehouse/query/dialect.ts`).
//
// Ships **INERT**: with no `KARMA_SQL_URL` the client is disabled and the caller
// keeps the PG path (like every Stage-0b reader, off by default). The engine lives
// in the separate Karma repo (`C:\Karma`); here we only speak its wire contract.
//
// Wire contract (`POST {KARMA_SQL_URL}/sql`):
//   req  { sql, tables: { <lowerName>: { datasetId, namespace, table } }, limit, user }
//   200  { columns: [{ name, type }], rows: [ { <col>: value } ] }
//   4xx/5xx { error }  — any non-2xx (or timeout) → caller falls back to PG.
// ═══════════════════════════════════════════════════════════════════

/** How the route names one referenced table for Karma's resolver: the Iceberg
 *  coordinate the dataset lives at (namespace `datasets`, table `ds_<hex>`). */
export interface KarmaTableRef {
  datasetId: string;
  namespace: string; // 'datasets'
  table: string; // 'ds_<uuid-no-dashes>'
}

export interface KarmaSqlRequest {
  /** The user's SQL, verbatim — Karma speaks the Spark/Databricks dialect natively,
   *  so it is NOT run through the PG dialect shim. */
  sql: string;
  /** lower(tableName) → Iceberg coordinate, for Karma's resolver. */
  tables: Record<string, KarmaTableRef>;
  /** Default row cap (Karma also enforces its own auto-LIMIT). */
  limit: number;
  /** Tenancy scope (the requesting user's id). */
  user: string;
}

export interface KarmaColumn {
  name: string;
  /** Engine/Arrow type name, e.g. "Int64", "Utf8". */
  type: string;
}

export interface KarmaSqlResponse {
  columns: KarmaColumn[];
  rows: Record<string, unknown>[];
}

/** The Karma service base URL (trailing slashes trimmed), or null when the engine
 *  isn't wired for this deployment (→ the caller keeps the PG path). */
export function karmaSqlUrl(): string | null {
  const raw = process.env.KARMA_SQL_URL?.trim();
  if (!raw) return null;
  const trimmed = raw.replace(/\/+$/, '');
  // Tolerate a scheme-less value (a bare host pasted into a deploy UI): fetch can't
  // parse it and would silently fall back to PG. Default to https.
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

/** Is the Karma SQL engine wired for this deployment? */
export function karmaSqlEnabled(): boolean {
  return karmaSqlUrl() !== null;
}

function karmaTimeoutMs(): number {
  const raw = parseInt(process.env.KARMA_SQL_TIMEOUT_MS || '30000', 10);
  return Number.isFinite(raw) && raw > 0 ? raw : 30_000;
}

/**
 * Execute a query on the Karma engine. **Throws** on a disabled client, transport
 * error, timeout, or non-2xx — the caller treats ANY throw as "fall back to PG".
 */
export async function karmaExecuteSql(req: KarmaSqlRequest): Promise<KarmaSqlResponse> {
  const base = karmaSqlUrl();
  if (!base) throw new Error('Karma SQL engine not configured (KARMA_SQL_URL unset)');

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), karmaTimeoutMs());
  try {
    const resp = await fetch(`${base}/sql`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req),
      signal: ctrl.signal,
    });
    if (!resp.ok) {
      const body = await resp.text().catch(() => '');
      throw new Error(`Karma SQL ${resp.status}: ${body.slice(0, 500) || resp.statusText}`);
    }
    const data = (await resp.json()) as KarmaSqlResponse;
    if (!data || !Array.isArray(data.columns) || !Array.isArray(data.rows)) {
      throw new Error('Karma SQL returned a malformed response (expected {columns, rows})');
    }
    return data;
  } finally {
    clearTimeout(timer);
  }
}
