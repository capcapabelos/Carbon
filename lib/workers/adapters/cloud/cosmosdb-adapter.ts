// lib/workers/adapters/cloud/cosmosdb-adapter.ts
/**
 * Azure Cosmos DB Adapter — Capa 1 + Capa 2 (HTTP-native equivalents)
 *
 * Implementación ÚNICA del adapter Azure Cosmos DB para el polling pipeline.
 * Extiende `BaseDatabaseAdapter` (el contrato vivo usado por
 * `BasePollingWorker`).
 *
 * ─────────────────────────────────────────────────────────────────
 * Por qué este adapter es DIFERENTE a los SQL adapters
 * ─────────────────────────────────────────────────────────────────
 *
 * Cosmos DB no expone wire protocol binario — todo es REST sobre HTTPS
 * con auth HMAC-SHA256. Eso significa que el patrón Capa 1 (pool de
 * conexiones TCP) y Capa 2 (cursor server-side via wire) no transfieren
 * literal. La equivalencia conceptual es:
 *
 *   Capa 1 SQL          → Capa 1 Cosmos
 *   pool de conexiones  → HTTP keep-alive (default de undici en Node 18+)
 *                          + 429 retry budget con exponential backoff
 *
 *   Capa 2 SQL          → Capa 2 Cosmos
 *   wire-protocol       → continuation token pagination en streamRows()
 *   server-side cursor    via header `x-ms-continuation`. Una sola query
 *                         lógica con paginación interna por el adapter.
 *
 *   Capa 4 (estimated_  → getRowCount() real via SELECT VALUE COUNT(1)
 *   rows hint para COPY)  + estimatedRows real en discoverTables.
 *                         Sin esto, el threshold dispatch del writer
 *                         nunca dispararía para Cosmos.
 *
 * ─────────────────────────────────────────────────────────────────
 * Bugs corregidos respecto al legacy inline en azure-polling-worker.ts
 * ─────────────────────────────────────────────────────────────────
 *
 *   1. Pagination rota: el legacy nunca leía `x-ms-continuation`. Solo
 *      paginaba via `_ts > lastValue`, perdiendo docs en boundary ties
 *      cuando varios docs comparten el mismo epoch second.
 *      → Ahora streamRows() usa el continuation token canónico de Cosmos
 *        dentro de UNA sola invocación, eliminando boundary skip.
 *
 *   2. 429 sin manejo: un solo rate limit mataba el sync entero.
 *      → Ahora cosmosFetch() respeta `x-ms-retry-after-ms` con jitter,
 *        hasta 5 reintentos con backoff exponencial.
 *
 *   3. estimatedRows = 0 hardcoded: el COPY threshold nunca disparaba.
 *      → Ahora discoverTables() ejecuta COUNT(1) por container en
 *        paralelo (con per-container error tolerance) y reporta el
 *        valor real.
 *
 *   4. Solo strategy='timestamp' funcionaba: full_scan / sequence
 *      ignoraban lastValue y refetcheaban los mismos docs.
 *      → streamRows() usa continuation token para todas las strategies;
 *        timestamp además aplica `_ts > lastValue` como cursor para
 *        cross-run resume.
 *
 * ─────────────────────────────────────────────────────────────────
 * Cross-run resume — la única limitación residual
 * ─────────────────────────────────────────────────────────────────
 *
 * Los continuation tokens de Cosmos solo son válidos durante la sesión
 * de query que los emitió — NO se pueden persistir entre runs. Si el
 * sync crashea mid-stream, el siguiente run NO puede continuar el
 * cursor exacto. La solución estándar de la industria (y la nuestra):
 *
 *   • Within-run pagination: continuation tokens (precisos, sin skip)
 *   • Cross-run resume:      `_ts > lastValue` cursor (best-effort)
 *
 * Riesgo residual: si N docs comparten exactamente el mismo `_ts`
 * (epoch en SEGUNDOS, no microsegundos) y el crash cae en medio del
 * grupo, los docs restantes con ese mismo `_ts` se skipean en el
 * resume. Mitigation: `_ts` collisions son raras en escrituras
 * orgánicas (requiere múltiples docs escritos en el mismo segundo
 * exacto). Para containers con ingesta en bulk transactions el riesgo
 * es mayor, pero los UPSERT semantics del writer hacen que re-procesar
 * es safe — solo se pierde el delta del crash mismo.
 *
 * ─────────────────────────────────────────────────────────────────
 * Compatibilidad
 * ─────────────────────────────────────────────────────────────────
 *   - Azure Cosmos DB SQL API (NoSQL document store)
 *   - Auth: SharedKey (master key)
 *   - Cualquier consistencia level
 *   - Containers particionados (cross-partition queries habilitadas)
 *
 * ─────────────────────────────────────────────────────────────────
 * Config (env vars)
 * ─────────────────────────────────────────────────────────────────
 *   COSMOSDB_MAX_RETRIES        — max 429 retries (default 5)
 *   COSMOSDB_TABLE_CONCURRENCY  — heredado del base, default 5
 *
 *   Nota: Cosmos DB cobra por RU. tableConcurrency=5 significa hasta
 *   5 containers consultados en paralelo, cada uno consumiendo RUs
 *   independientes. Si tu account tiene throughput compartido bajo,
 *   bajar AZURE_TABLE_CONCURRENCY=2 vía env.
 *
 * ─────────────────────────────────────────────────────────────────
 * Credentials format
 * ─────────────────────────────────────────────────────────────────
 *   {
 *     account: 'mycosmosaccount',  // sin .documents.azure.com
 *     key: '<primary or secondary master key>',
 *     database: 'myDatabase',
 *   }
 */

import {
  BaseDatabaseAdapter,
  ConnectionCredentials,
  TableSchema,
  FetchResult,
  PollingStrategy,
  RowBatch,
  StreamRowsConfig,
} from '@/lib/workers/polling/base-polling-worker';
import { workerLogger } from '@/lib/logger';
import crypto from 'crypto';

// ============================================================================
// TYPES
// ============================================================================

export interface CosmosDBCredentials extends ConnectionCredentials {
  account: string;
  key: string;
  database: string;
}

// ============================================================================
// CONSTANTS
// ============================================================================

const COSMOS_API_VERSION = '2018-12-31';
const MAX_RETRIES = parseInt(process.env.COSMOSDB_MAX_RETRIES || '5', 10);

// ============================================================================
// AUTH HELPER
// ============================================================================

/**
 * Builds the HMAC-SHA256 signed authorization token Cosmos DB requires
 * on every request. The signature covers the verb, resourceType,
 * resourceLink, and date — any drift breaks auth.
 */
function cosmosAuthToken(
  verb: string,
  resourceType: string,
  resourceLink: string,
  dateStr: string,
  masterKey: string
): string {
  const text = `${verb}\n${resourceType}\n${resourceLink}\n${dateStr.toLowerCase()}\n\n`;
  const keyBuf = Buffer.from(masterKey, 'base64');
  const hmac = crypto.createHmac('sha256', keyBuf);
  hmac.update(Buffer.from(text, 'utf8'));
  const signature = hmac.digest('base64');
  return encodeURIComponent(`type=master&ver=1.0&sig=${signature}`);
}

// ============================================================================
// COSMOS DB ADAPTER
// ============================================================================

export class CosmosDBAdapter extends BaseDatabaseAdapter {
  private account: string = '';
  private key: string = '';
  private database: string = '';
  private connected: boolean = false;

  get serviceName(): string {
    return 'Azure Cosmos DB';
  }

  private get baseUrl(): string {
    return `https://${this.account}.documents.azure.com`;
  }

  // ──────────────────────────────────────────────────────────────────────────
  // LIFECYCLE
  // ──────────────────────────────────────────────────────────────────────────

  /**
   * "Connects" — for an HTTP-based source this just stores credentials and
   * marks the adapter as ready. No actual TCP connection happens here;
   * undici (Node's built-in fetch) handles connection pooling and keep-alive
   * automatically across requests to the same host.
   */
  async connect(credentials: ConnectionCredentials): Promise<void> {
    if (this.connected) return; // idempotent

    const creds = credentials as CosmosDBCredentials;
    if (!creds.account || !creds.key || !creds.database) {
      throw new Error('Cosmos DB requires account, key, and database');
    }

    this.account = creds.account;
    this.key = creds.key;
    this.database = creds.database;
    this.credentials = creds;
    this.connected = true;

    workerLogger.info(
      { account: this.account, database: this.database },
      '✅ [Cosmos] Adapter ready'
    );
  }

  async disconnect(): Promise<void> {
    this.account = '';
    this.key = '';
    this.database = '';
    this.connected = false;
  }

  /**
   * Validates that the credentials reach the configured database. Cheap:
   * one GET on the database resource.
   */
  async testConnection(): Promise<boolean> {
    if (!this.connected) return false;
    try {
      const resourceLink = `dbs/${this.database}`;
      const dateStr = new Date().toUTCString();
      const res = await this.cosmosFetch(`${this.baseUrl}/${resourceLink}`, {
        method: 'GET',
        headers: {
          'Authorization': cosmosAuthToken('get', 'dbs', resourceLink, dateStr, this.key),
          'x-ms-version': COSMOS_API_VERSION,
          'x-ms-date': dateStr,
        },
      });
      // 200 = ok. 401 = wrong key but endpoint reachable (host valid).
      return res.ok || res.status === 401;
    } catch {
      return false;
    }
  }

  // ──────────────────────────────────────────────────────────────────────────
  // CAPA 1 EQUIVALENT — cosmosFetch with 429 retry + exponential backoff
  // ──────────────────────────────────────────────────────────────────────────

  /**
   * Wrapper around fetch() that transparently handles Cosmos's rate limiting.
   *
   * Cosmos DB charges per RU (Request Unit). When a query exceeds the
   * provisioned RU/s, Cosmos returns HTTP 429 with `x-ms-retry-after-ms`
   * indicating the minimum wait before retrying. The legacy adapter would
   * throw on 429, killing the entire sync. Now we honor the retry hint
   * with a small jitter (avoid thundering-herd on shared throughput) and
   * retry up to MAX_RETRIES times.
   *
   * Other 5xx errors are NOT retried — those are server-side issues that
   * usually need intervention. Network errors (rejected promises) are
   * retried once with a 1s backoff as a defensive measure for transient
   * connection drops.
   */
  private async cosmosFetch(
    url: string,
    options: RequestInit
  ): Promise<Response> {
    let lastError: any = null;

    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      try {
        const res = await fetch(url, options);

        if (res.status !== 429) {
          return res;
        }

        // 429 — read retry-after hint from header, add jitter, sleep
        const retryAfterMs = parseInt(
          res.headers.get('x-ms-retry-after-ms') || '1000',
          10
        );
        const jitter = Math.random() * 200;
        const sleepMs = retryAfterMs + jitter;

        workerLogger.warn(
          { attempt: attempt + 1, retryAfterMs, sleepMs: Math.round(sleepMs) },
          `⚠️ [Cosmos] Rate limited (429), backing off ${Math.round(sleepMs)}ms`
        );

        await new Promise<void>(resolve => setTimeout(resolve, sleepMs));
      } catch (err: any) {
        // Network error — retry once with 1s backoff
        lastError = err;
        if (attempt < MAX_RETRIES - 1) {
          await new Promise<void>(resolve => setTimeout(resolve, 1000));
        }
      }
    }

    // After all retries exhausted, surface the last error or do one final attempt
    if (lastError) throw lastError;
    return await fetch(url, options);
  }

  // ──────────────────────────────────────────────────────────────────────────
  // DISCOVERY
  // ──────────────────────────────────────────────────────────────────────────

  async discoverTables(): Promise<TableSchema[]> {
    this.assertConnected();

    const resourceLink = `dbs/${this.database}`;
    const dateStr = new Date().toUTCString();
    const res = await this.cosmosFetch(`${this.baseUrl}/${resourceLink}/colls`, {
      method: 'GET',
      headers: {
        'Authorization': cosmosAuthToken('get', 'colls', resourceLink, dateStr, this.key),
        'x-ms-version': COSMOS_API_VERSION,
        'x-ms-date': dateStr,
      },
    });

    if (!res.ok) {
      workerLogger.warn(
        { status: res.status },
        '⚠️ [Cosmos] Failed to list containers'
      );
      return [];
    }

    const data = await res.json();
    const containers: any[] = data.DocumentCollections || [];

    // Parallel COUNT(1) per container so the COPY threshold dispatch
    // (Capa 4) gets a real estimatedRows. Per-container errors are
    // tolerated — that container just reports 0 estimated rows.
    const tables: TableSchema[] = await Promise.all(
      containers.map(async (container: any) => {
        let estimatedRows = 0;
        try {
          estimatedRows = await this.getRowCount(container.id);
        } catch {
          /* non-fatal — fall back to 0 */
        }

        return {
          tableName: container.id,
          schema: this.database,
          columns: [
            // Cosmos documents have arbitrary fields. We expose `id` and
            // `_ts` as the canonical contract — the actual schema is
            // inferred during sync from the first batch by createStreamingFetcher.
            { name: 'id', type: 'STRING', nullable: false, isPrimaryKey: true },
            { name: '_ts', type: 'INTEGER', nullable: false, isPrimaryKey: false },
          ],
          estimatedRows,
          hasTimestampColumn: true,
          suggestedTimestampColumn: '_ts',
          hasSequenceColumn: false,
        };
      })
    );

    workerLogger.info(
      { count: tables.length, totalRows: tables.reduce((s, t) => s + t.estimatedRows, 0) },
      '📊 [Cosmos] Containers discovered with row counts'
    );

    return tables;
  }

  // ──────────────────────────────────────────────────────────────────────────
  // STATS / METADATA
  // ──────────────────────────────────────────────────────────────────────────

  /**
   * Real row count via `SELECT VALUE COUNT(1) FROM c`. Costs RUs proportional
   * to the container size, but runs once per discovery (not per sync), so
   * the cost is bounded.
   */
  async getRowCount(tableName: string, _schema?: string): Promise<number> {
    this.assertConnected();
    const resourceLink = `dbs/${this.database}/colls/${tableName}`;

    try {
      const dateStr = new Date().toUTCString();
      const res = await this.cosmosFetch(`${this.baseUrl}/${resourceLink}/docs`, {
        method: 'POST',
        headers: {
          'Authorization': cosmosAuthToken('post', 'docs', resourceLink, dateStr, this.key),
          'x-ms-version': COSMOS_API_VERSION,
          'x-ms-date': dateStr,
          'Content-Type': 'application/query+json',
          'x-ms-documentdb-isquery': 'True',
          'x-ms-documentdb-query-enablecrosspartition': 'True',
        },
        body: JSON.stringify({
          query: 'SELECT VALUE COUNT(1) FROM c',
          parameters: [],
        }),
      });

      if (!res.ok) return 0;
      const data = await res.json();
      // SELECT VALUE COUNT(1) returns Documents: [<number>]
      return Number(data.Documents?.[0] || 0);
    } catch (err: any) {
      workerLogger.warn(
        { container: tableName, error: err.message },
        '⚠️ [Cosmos] getRowCount failed'
      );
      return 0;
    }
  }

  // ──────────────────────────────────────────────────────────────────────────
  // FETCH (single batch — used by getSampleRows fallback, custom queries)
  // ──────────────────────────────────────────────────────────────────────────

  async fetchRows(config: {
    tableName: string;
    schema?: string;
    strategy: PollingStrategy;
    timestampColumn?: string;
    sequenceColumn?: string;
    lastValue?: string | number | null;
    limit?: number;
    customQuery?: string;
  }): Promise<FetchResult> {
    this.assertConnected();
    const limit = config.limit || 1000;
    const container = config.tableName;
    const resourceLink = `dbs/${this.database}/colls/${container}`;

    // Build the SQL query. For incremental syncs we use _ts > lastValue
    // as the cursor. For full_scan there's no WHERE — the default Cosmos
    // ordering plus the limit gives us a deterministic first batch.
    let query = 'SELECT * FROM c';
    const parameters: any[] = [];

    if (config.strategy === 'timestamp' && config.lastValue) {
      query = 'SELECT * FROM c WHERE c._ts > @lastTs ORDER BY c._ts ASC';
      parameters.push({ name: '@lastTs', value: Number(config.lastValue) });
    }

    try {
      const dateStr = new Date().toUTCString();
      const res = await this.cosmosFetch(`${this.baseUrl}/${resourceLink}/docs`, {
        method: 'POST',
        headers: {
          'Authorization': cosmosAuthToken('post', 'docs', resourceLink, dateStr, this.key),
          'x-ms-version': COSMOS_API_VERSION,
          'x-ms-date': dateStr,
          'Content-Type': 'application/query+json',
          'x-ms-documentdb-isquery': 'True',
          'x-ms-max-item-count': String(limit),
          'x-ms-documentdb-query-enablecrosspartition': 'True',
        },
        body: JSON.stringify({ query, parameters }),
      });

      if (!res.ok) {
        throw new Error(`Cosmos query failed: ${res.status} ${res.statusText}`);
      }

      const data = await res.json();
      const documents: any[] = data.Documents || [];
      const rows = documents.map(doc => this.safeRow(doc));

      let lastValue: string | number | null = config.lastValue || null;
      if (rows.length > 0) {
        const lastDoc = documents[documents.length - 1];
        if (lastDoc._ts !== undefined) lastValue = lastDoc._ts;
      }

      return {
        rows,
        lastValue,
        hasMore: documents.length >= limit,
      };
    } catch (err: any) {
      workerLogger.error(
        { container, error: err.message },
        '❌ [Cosmos] fetchRows failed'
      );
      return { rows: [], lastValue: null, hasMore: false };
    }
  }

  // ──────────────────────────────────────────────────────────────────────────
  // CAPA 2 EQUIVALENT — Native streaming via continuation tokens
  // ──────────────────────────────────────────────────────────────────────────

  /**
   * Native streaming override. Issues ONE logical query against Cosmos and
   * paginates internally using continuation tokens — Cosmos's canonical
   * cursor mechanism — yielding batches as they arrive.
   *
   * Why this is faster (and CORRECT) vs the default loop-fetchRows fallback:
   *
   *   • Default impl: N round-trips for N×batchSize rows. Each one re-runs
   *     the query from scratch with a new `_ts > lastValue` clause. The
   *     `_ts > lastValue` cursor LOSES rows when multiple docs share the
   *     same epoch second — boundary skip bug.
   *
   *   • This impl: 1 query setup. Subsequent batches request the same
   *     query but pass the `x-ms-continuation` header from the previous
   *     response. Cosmos resumes EXACTLY where the previous batch left
   *     off — no skip, no duplicate, regardless of `_ts` collisions.
   *     The query still has the WHERE _ts > lastValue clause to support
   *     cross-run resume from a checkpoint, but within a single run all
   *     pagination is via continuation token.
   *
   * Rate limit handling:
   *   Each request goes through cosmosFetch() which transparently handles
   *   429 responses with exponential backoff. The stream pauses naturally
   *   during retry — no special logic needed.
   *
   * RAM profile:
   *   We accumulate rows into a buffer of `config.batchSize` docs, then
   *   yield. The continuation loop fetches the next page only after the
   *   consumer has finished writing the previous batch (because the for-await
   *   in the consumer applies natural backpressure to our `yield`).
   *   Total RAM in flight: 1× batchSize docs at any time.
   */
  async *streamRows(config: StreamRowsConfig): AsyncIterable<RowBatch> {
    this.assertConnected();

    const container = config.tableName;
    const resourceLink = `dbs/${this.database}/colls/${container}`;

    // Build the query. For cross-run resume, the WHERE _ts > lastValue
    // anchors us at the checkpoint. Within the run, continuation tokens
    // handle pagination precisely.
    let query = 'SELECT * FROM c';
    const parameters: any[] = [];

    if (config.strategy === 'timestamp' && config.lastValue) {
      query = 'SELECT * FROM c WHERE c._ts > @lastTs ORDER BY c._ts ASC';
      parameters.push({ name: '@lastTs', value: Number(config.lastValue) });
    }

    let continuationToken: string | null = null;
    let lastTsValue: number | null =
      config.lastValue != null ? Number(config.lastValue) : null;
    let totalYielded = 0;

    // Pagination loop — terminates when Cosmos stops returning a
    // continuation token OR when we hit the maxRows budget.
    while (totalYielded < config.maxRows) {
      const dateStr = new Date().toUTCString();
      const headers: Record<string, string> = {
        'Authorization': cosmosAuthToken('post', 'docs', resourceLink, dateStr, this.key),
        'x-ms-version': COSMOS_API_VERSION,
        'x-ms-date': dateStr,
        'Content-Type': 'application/query+json',
        'x-ms-documentdb-isquery': 'True',
        'x-ms-max-item-count': String(config.batchSize),
        'x-ms-documentdb-query-enablecrosspartition': 'True',
      };
      if (continuationToken) {
        headers['x-ms-continuation'] = continuationToken;
      }

      const res = await this.cosmosFetch(`${this.baseUrl}/${resourceLink}/docs`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ query, parameters }),
      });

      if (!res.ok) {
        throw new Error(
          `[Cosmos] streamRows query failed: ${res.status} ${res.statusText}`
        );
      }

      const data = await res.json();
      const documents: any[] = data.Documents || [];

      if (documents.length > 0) {
        // Track latest _ts for cross-run resume cursor
        const lastDoc = documents[documents.length - 1];
        if (lastDoc._ts !== undefined) {
          lastTsValue = Number(lastDoc._ts);
        }

        const cleanedRows = documents.map(doc => this.safeRow(doc));

        yield {
          rows: cleanedRows,
          lastValue: lastTsValue,
        };

        totalYielded += cleanedRows.length;
      }

      // Read continuation token from response. If missing, we've
      // exhausted the result set — no more pages.
      continuationToken = res.headers.get('x-ms-continuation');
      if (!continuationToken) break;
    }
  }

  // ──────────────────────────────────────────────────────────────────────────
  // CHANGE DETECTION
  // ──────────────────────────────────────────────────────────────────────────

  /**
   * Quick check before a sync: are there any docs newer than `lastSync`?
   * Uses a COUNT query so we don't fetch the actual data — much cheaper
   * than even a single batch fetch.
   */
  async hasChangesSince(
    tableName: string,
    _schema?: string,
    _timestampColumn?: string,
    lastSync?: string
  ): Promise<boolean> {
    if (!lastSync) return true;
    this.assertConnected();

    try {
      const container = tableName;
      const resourceLink = `dbs/${this.database}/colls/${container}`;
      const lastTs = Math.floor(new Date(lastSync).getTime() / 1000);

      const dateStr = new Date().toUTCString();
      const res = await this.cosmosFetch(`${this.baseUrl}/${resourceLink}/docs`, {
        method: 'POST',
        headers: {
          'Authorization': cosmosAuthToken('post', 'docs', resourceLink, dateStr, this.key),
          'x-ms-version': COSMOS_API_VERSION,
          'x-ms-date': dateStr,
          'Content-Type': 'application/query+json',
          'x-ms-documentdb-isquery': 'True',
          'x-ms-max-item-count': '1',
          'x-ms-documentdb-query-enablecrosspartition': 'True',
        },
        body: JSON.stringify({
          query: 'SELECT VALUE COUNT(1) FROM c WHERE c._ts > @ts',
          parameters: [{ name: '@ts', value: lastTs }],
        }),
      });

      if (!res.ok) return true; // assume changes on error — safer
      const data = await res.json();
      return Number(data.Documents?.[0] || 0) > 0;
    } catch {
      return true;
    }
  }

  // ──────────────────────────────────────────────────────────────────────────
  // ROW HELPERS
  // ──────────────────────────────────────────────────────────────────────────

  getRowId(row: Record<string, any>, _tableName: string): string {
    return row.id || Object.values(row).slice(0, 3).join('-');
  }

  /**
   * Strips Cosmos system properties (`_rid`, `_self`, `_etag`, `_attachments`)
   * before exposing the document. Keeps `_ts` because it's the cursor column
   * and useful metadata for the dataset.
   */
  private safeRow(row: Record<string, any>): Record<string, any> {
    const safe: Record<string, any> = {};
    for (const [k, v] of Object.entries(row)) {
      if (k.startsWith('_') && k !== '_ts') continue;
      safe[k] = v;
    }
    return safe;
  }

  // ──────────────────────────────────────────────────────────────────────────
  // INTERNAL
  // ──────────────────────────────────────────────────────────────────────────

  private assertConnected(): void {
    if (!this.connected) {
      throw new Error('[Cosmos] Adapter not initialized — call connect() first');
    }
  }
}
