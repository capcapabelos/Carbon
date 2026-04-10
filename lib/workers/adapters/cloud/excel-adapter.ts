// lib/workers/adapters/cloud/excel-adapter.ts
/**
 * Microsoft Excel Adapter — Capa 1 + Capa 2 (Microsoft Graph API native)
 *
 * Implementación ÚNICA del adapter Excel para el polling pipeline.
 * Extiende `BaseDatabaseAdapter` (el contrato vivo usado por
 * `BasePollingWorker`).
 *
 * ─────────────────────────────────────────────────────────────────
 * CAPA 1 — graphFetch wrapper (HTTP equivalent of pool resilience)
 * ─────────────────────────────────────────────────────────────────
 *
 * Microsoft Graph tiene throttling agresivo (especialmente Excel API
 * que es de los más rate-limited) y devuelve HTTP 429 con `Retry-After`
 * en SEGUNDOS (no ms como Cosmos). El legacy hacía `if (!res.ok) throw`
 * — un solo throttle mataba el sync. Ahora todas las requests pasan
 * por `graphFetch()` que:
 *
 *   • Respeta `Retry-After` (segundos) con jitter de hasta 200ms
 *   • Reintenta hasta MAX_RETRIES veces
 *   • Auto-refresca el token cuando recibe 401 (si tenemos
 *     client_credentials disponibles)
 *
 * Para el accessToken directo (paste manual del usuario), no podemos
 * refrescar — el 401 propaga como error final del sync.
 *
 * ─────────────────────────────────────────────────────────────────
 * CAPA 2 — Native streaming via range slicing
 * ─────────────────────────────────────────────────────────────────
 *
 * Antes (legacy):
 *   - fetchRows() pedía `usedRange` COMPLETO (cargando MB de datos
 *     en RAM) y luego hacía `values.slice(1, 1+limit)` JS-side
 *   - El `lastValue` era `rows.length.toString()` — no un cursor real
 *   - El siguiente call refetcheaba la misma URL → loop infinito
 *   - Una sheet de 100K filas era inviable
 *
 * Ahora (override `streamRows`):
 *   - 1 GET cheap a `usedRange?$select=address,rowCount,columnCount`
 *     que devuelve SOLO el bounding box, sin values (~50 bytes)
 *   - 1 GET para los headers (row 1 únicamente)
 *   - Loop de GETs a `range(address='A2:Z1001')`, `range(address='A1002:Z2001')`...
 *     cada uno descarga UN chunk de N filas
 *   - El `lastValue` es el row number absoluto (e.g. "1500") → resume
 *     cross-run perfecto
 *   - RAM constante = 1 chunk en flight
 *
 * Excel API soporta `range(address='...')` nativo via Microsoft Graph.
 * No es continuation token (Excel no tiene), pero el row-number cursor
 * es deterministico y persistible — mejor que continuation tokens en
 * realidad para resume cross-run.
 *
 * ─────────────────────────────────────────────────────────────────
 * Compatibilidad
 * ─────────────────────────────────────────────────────────────────
 *   - Microsoft 365 personal y business
 *   - OneDrive Personal y OneDrive for Business
 *   - SharePoint Document Libraries (mismo path /me/drive)
 *   - Auth: accessToken directo OR client_credentials (clientId+secret+tenantId)
 *
 * ─────────────────────────────────────────────────────────────────
 * Config (env vars)
 * ─────────────────────────────────────────────────────────────────
 *   EXCEL_MAX_RETRIES        — max 429 retries (default 5)
 *   EXCEL_TABLE_CONCURRENCY  — heredado del base, default 5
 *
 *   Nota: Microsoft Graph rate limits son globales por tenant. Sync
 *   paralelo de muchos workbooks puede saturar el quota. Bajar
 *   EXCEL_TABLE_CONCURRENCY=2 si ves muchos 429s en logs.
 *
 * ─────────────────────────────────────────────────────────────────
 * Credentials format
 * ─────────────────────────────────────────────────────────────────
 *   { accessToken: '<bearer token>' }                          // direct
 *   OR
 *   { clientId, clientSecret, tenantId: 'common' }             // client_credentials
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

// ============================================================================
// TYPES
// ============================================================================

export interface ExcelCredentials extends ConnectionCredentials {
  accessToken?: string;
  clientId?: string;
  clientSecret?: string;
  tenantId?: string;
}

// ============================================================================
// CONSTANTS
// ============================================================================

const GRAPH_BASE = 'https://graph.microsoft.com/v1.0';
const MAX_RETRIES = parseInt(process.env.EXCEL_MAX_RETRIES || '5', 10);

/**
 * Max rows pulled per range() request. Microsoft Graph doesn't enforce
 * a strict cell limit but very large ranges (>50K cells) can timeout
 * or 503. 2000 rows × ~20 cols = ~40K cells fits comfortably.
 */
const ROWS_PER_CHUNK = 2000;

// ============================================================================
// EXCEL ADAPTER
// ============================================================================

export class ExcelAdapter extends BaseDatabaseAdapter {
  private token: string | null = null;

  get serviceName(): string {
    return 'Microsoft Excel';
  }

  // ──────────────────────────────────────────────────────────────────────────
  // LIFECYCLE
  // ──────────────────────────────────────────────────────────────────────────

  /**
   * Resolves a Microsoft Graph access token from the credentials. Idempotent:
   * calling connect() twice with the same credentials reuses the existing
   * token.
   *
   * Two auth paths:
   *   - `accessToken`: paste from Graph Explorer or pre-acquired bearer
   *   - `clientId + clientSecret + tenantId`: client_credentials flow
   *     (re-issuable when 401 hits — graphFetch handles auto-refresh)
   */
  async connect(credentials: ConnectionCredentials): Promise<void> {
    if (this.token) return; // idempotent

    const creds = credentials as ExcelCredentials;
    this.credentials = creds;

    this.token = await this.fetchToken(creds);
    if (!this.token) {
      throw new Error('Failed to obtain Microsoft Graph token');
    }

    workerLogger.info(
      { hasClientCredentials: !!(creds.clientId && creds.clientSecret) },
      '✅ [Excel] Connected to Microsoft Graph'
    );
  }

  async disconnect(): Promise<void> {
    this.token = null;
  }

  /**
   * Verifies the token works against /me/drive — cheap (~100ms).
   */
  async testConnection(): Promise<boolean> {
    if (!this.token) return false;
    try {
      const res = await this.graphFetch(`${GRAPH_BASE}/me/drive`);
      return res.ok;
    } catch {
      return false;
    }
  }

  // ──────────────────────────────────────────────────────────────────────────
  // CAPA 1 EQUIVALENT — graphFetch with 429 retry + auto token refresh
  // ──────────────────────────────────────────────────────────────────────────

  /**
   * Wraps fetch() with Microsoft Graph specific resilience:
   *
   *   • 429 throttling: respects `Retry-After` header (in seconds, NOT ms
   *     unlike Cosmos `x-ms-retry-after-ms`). Retries with jitter up to
   *     MAX_RETRIES times.
   *   • 401 unauthorized: if we have client_credentials, re-fetches the
   *     token and retries once. For direct accessToken, propagates the
   *     401 because we can't refresh.
   *   • 5xx errors: NOT retried — those are server-side issues.
   *
   * Returns the final Response (caller handles non-200 statuses).
   */
  private async graphFetch(
    url: string,
    init: RequestInit = {},
    allowTokenRefresh = true
  ): Promise<Response> {
    let attempt = 0;
    let lastRes: Response | null = null;

    while (attempt < MAX_RETRIES) {
      const headers: Record<string, string> = {
        'Authorization': `Bearer ${this.token}`,
        ...((init.headers as Record<string, string>) || {}),
      };

      const res = await fetch(url, { ...init, headers });
      lastRes = res;

      // 401 — try to refresh the token once and retry
      if (res.status === 401 && allowTokenRefresh && this.canRefreshToken()) {
        workerLogger.info('🔄 [Excel] 401 received, attempting token refresh');
        const newToken = await this.fetchToken(this.credentials as ExcelCredentials);
        if (newToken) {
          this.token = newToken;
          // Retry once with the new token, but disable further refresh to
          // prevent infinite loops if the new token is also rejected.
          return this.graphFetch(url, init, false);
        }
      }

      // 429 — read Retry-After (seconds) + jitter, sleep, retry
      if (res.status === 429) {
        attempt++;
        const retryAfterSec = parseInt(res.headers.get('Retry-After') || '5', 10);
        const sleepMs = retryAfterSec * 1000 + Math.random() * 200;
        workerLogger.warn(
          { attempt, retryAfterSec },
          `⚠️ [Excel] Throttled (429), backing off ${Math.round(sleepMs)}ms`
        );
        await new Promise<void>(resolve => setTimeout(resolve, sleepMs));
        continue;
      }

      return res;
    }

    // Exhausted retries — return the last 429 response so the caller
    // can surface a meaningful error.
    return lastRes!;
  }

  /**
   * True if we have client_credentials and can re-issue a token on 401.
   * Direct-paste accessToken users can't refresh (they own the token).
   */
  private canRefreshToken(): boolean {
    const creds = this.credentials as ExcelCredentials;
    return !!(creds?.clientId && creds?.clientSecret);
  }

  /**
   * Fetches a Microsoft Graph access token. Returns null if neither auth
   * path is available.
   */
  private async fetchToken(creds: ExcelCredentials): Promise<string | null> {
    if (creds.accessToken) return creds.accessToken;

    const { clientId, clientSecret, tenantId = 'common' } = creds;
    if (!clientId || !clientSecret) return null;

    try {
      const res = await fetch(
        `https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/token`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            client_id: clientId,
            client_secret: clientSecret,
            scope: 'https://graph.microsoft.com/.default',
            grant_type: 'client_credentials',
          }).toString(),
        }
      );
      if (!res.ok) return null;
      const data = await res.json();
      return data.access_token || null;
    } catch (err: any) {
      workerLogger.error(
        { error: err.message },
        '❌ [Excel] Token fetch failed'
      );
      return null;
    }
  }

  // ──────────────────────────────────────────────────────────────────────────
  // DISCOVERY
  // ──────────────────────────────────────────────────────────────────────────

  /**
   * Lists all .xlsx files in the user's drive, then for each file lists
   * its worksheets. Each worksheet becomes a "table" with composite name
   * `<workbookId>:<sheetName>`.
   *
   * For each sheet we also fetch `usedRange?$select=address,rowCount,columnCount`
   * (cheap — no values returned) so we can populate `estimatedRows` real.
   * That's what activates Capa 4 COPY threshold dispatch downstream.
   */
  async discoverTables(): Promise<TableSchema[]> {
    this.assertConnected();
    const tables: TableSchema[] = [];

    try {
      // Aligned with the other adapters' TABLES_SAFETY_LIMIT (500)
      const res = await this.graphFetch(
        `${GRAPH_BASE}/me/drive/root/search(q='.xlsx')?$select=id,name,size,lastModifiedDateTime&$top=500`
      );
      if (!res.ok) {
        workerLogger.warn(
          { status: res.status },
          '⚠️ [Excel] Failed to list workbooks'
        );
        return [];
      }

      const data = await res.json();
      const files: any[] = data.value || [];

      // Per-workbook: list worksheets and probe usedRange dimensions in parallel
      for (const file of files) {
        try {
          const sheetsRes = await this.graphFetch(
            `${GRAPH_BASE}/me/drive/items/${file.id}/workbook/worksheets`
          );
          if (!sheetsRes.ok) continue;

          const sheetsData = await sheetsRes.json();
          const sheets: any[] = sheetsData.value || [];

          // Probe each sheet's usedRange in parallel — per-sheet errors
          // are tolerated (sheet just reports 0 estimated rows).
          const sheetTables = await Promise.all(
            sheets.map(async (sheet: any) => {
              let estimatedRows = 0;
              try {
                const dimRes = await this.graphFetch(
                  `${GRAPH_BASE}/me/drive/items/${file.id}/workbook/worksheets('${encodeURIComponent(sheet.name)}')/usedRange?$select=address,rowCount,columnCount`
                );
                if (dimRes.ok) {
                  const dim = await dimRes.json();
                  // Subtract 1 for the header row
                  estimatedRows = Math.max(0, (dim.rowCount || 0) - 1);
                }
              } catch {
                /* non-fatal */
              }

              return {
                tableName: `${file.id}:${sheet.name}`,
                schema: file.name,
                columns: [],
                estimatedRows,
                hasTimestampColumn: false,
                hasSequenceColumn: false,
              } as TableSchema;
            })
          );

          tables.push(...sheetTables);
        } catch {
          // Skip inaccessible workbooks
        }
      }

      workerLogger.info(
        {
          workbooks: files.length,
          sheets: tables.length,
          totalRows: tables.reduce((s, t) => s + t.estimatedRows, 0),
        },
        '📊 [Excel] Workbooks and sheets discovered'
      );
    } catch (err: any) {
      workerLogger.error({ error: err.message }, '❌ [Excel] Discovery failed');
    }

    return tables;
  }

  // ──────────────────────────────────────────────────────────────────────────
  // STATS / METADATA
  // ──────────────────────────────────────────────────────────────────────────

  async getRowCount(tableName: string, _schema?: string): Promise<number> {
    this.assertConnected();
    const parsed = this.parseTableName(tableName);
    if (!parsed) return 0;

    try {
      const res = await this.graphFetch(
        `${GRAPH_BASE}/me/drive/items/${parsed.workbookId}/workbook/worksheets('${encodeURIComponent(parsed.sheetName)}')/usedRange?$select=rowCount`
      );
      if (!res.ok) return 0;
      const dim = await res.json();
      return Math.max(0, (dim.rowCount || 0) - 1); // exclude header row
    } catch {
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
    const parsed = this.parseTableName(config.tableName);
    if (!parsed) return { rows: [], lastValue: null, hasMore: false };

    const limit = config.limit || 1000;
    const startRow = config.lastValue ? Number(config.lastValue) + 1 : 2;

    try {
      // 1. Get bounding box (cheap — no values)
      const bbox = await this.fetchBoundingBox(parsed);
      if (!bbox || bbox.rowCount <= 1) {
        return { rows: [], lastValue: null, hasMore: false };
      }

      // 2. Fetch headers (always row 1)
      const headers = await this.fetchHeaders(parsed, bbox.lastCol);
      if (headers.length === 0) {
        return { rows: [], lastValue: null, hasMore: false };
      }

      // 3. Fetch one chunk of data rows
      const endRow = Math.min(startRow + limit - 1, bbox.lastRow);
      if (startRow > bbox.lastRow) {
        return { rows: [], lastValue: null, hasMore: false };
      }

      const rows = await this.fetchRangeChunk(
        parsed,
        startRow,
        endRow,
        bbox.lastCol,
        headers
      );

      return {
        rows,
        lastValue: String(endRow),
        hasMore: endRow < bbox.lastRow,
      };
    } catch (err: any) {
      workerLogger.error(
        { sheet: config.tableName, error: err.message },
        '❌ [Excel] fetchRows failed'
      );
      return { rows: [], lastValue: null, hasMore: false };
    }
  }

  // ──────────────────────────────────────────────────────────────────────────
  // CAPA 2 EQUIVALENT — Native streaming via range slicing
  // ──────────────────────────────────────────────────────────────────────────

  /**
   * Native streaming override. Walks an Excel sheet via `range(address='...')`
   * chunks, yielding batches of N rows without ever loading the full
   * usedRange in RAM.
   *
   * Why this is faster (and CORRECT) vs the default loop-fetchRows fallback:
   *
   *   • Default impl: each fetchRows() call re-fetches the bounding box +
   *     headers + one chunk. 3 round-trips per batch.
   *
   *   • This impl: bounding box + headers fetched ONCE at the start.
   *     Each subsequent batch = 1 round-trip (just the chunk). For a
   *     1M-row sync that's the difference between 3000 round-trips and
   *     ~1001 round-trips.
   *
   * Pagination cursor:
   *   We use the absolute Excel row number as the cursor. It's deterministic,
   *   persistible across runs (unlike Cosmos continuation tokens), and
   *   precise (no boundary tie issues like _ts in seconds). Resume from
   *   checkpoint = `currentRow = lastValue + 1`.
   *
   * RAM profile:
   *   Each chunk is held briefly while parsing into row objects, then
   *   the buffer of `config.batchSize` row objects is yielded. Total in
   *   flight: ~2 × batchSize rows. 1M-row sheet or 100M-row sheet — same RAM.
   */
  async *streamRows(config: StreamRowsConfig): AsyncIterable<RowBatch> {
    this.assertConnected();
    const parsed = this.parseTableName(config.tableName);
    if (!parsed) return;

    // 1. Get bounding box (cheap — no values, ~50 bytes response)
    const bbox = await this.fetchBoundingBox(parsed);
    if (!bbox || bbox.rowCount <= 1) return; // empty or only headers

    // 2. Fetch headers ONCE (row 1 only)
    const headers = await this.fetchHeaders(parsed, bbox.lastCol);
    if (headers.length === 0) return;

    // 3. Resume cursor — start from `lastValue + 1` if we have a checkpoint,
    //    else from row 2 (skip header).
    let currentRow = config.lastValue ? Number(config.lastValue) + 1 : 2;
    if (currentRow < 2) currentRow = 2;
    if (currentRow > bbox.lastRow) return; // already at the end

    let buffer: Record<string, any>[] = [];
    let lastCursorValue: string | number | null = config.lastValue ?? null;
    let totalYielded = 0;

    // Pagination loop — terminates when we exhaust the sheet OR hit maxRows
    while (currentRow <= bbox.lastRow && totalYielded < config.maxRows) {
      const chunkEnd = Math.min(currentRow + ROWS_PER_CHUNK - 1, bbox.lastRow);

      const chunkRows = await this.fetchRangeChunk(
        parsed,
        currentRow,
        chunkEnd,
        bbox.lastCol,
        headers
      );

      // Accumulate into buffers of batchSize, yield when full
      for (let i = 0; i < chunkRows.length; i++) {
        buffer.push(chunkRows[i]);
        // Track row number for cross-run resume
        lastCursorValue = String(currentRow + i);

        if (buffer.length >= config.batchSize) {
          yield { rows: buffer, lastValue: lastCursorValue };
          totalYielded += buffer.length;
          buffer = [];

          if (totalYielded >= config.maxRows) {
            return;
          }
        }
      }

      currentRow = chunkEnd + 1;
    }

    // Final partial batch — flush whatever's left
    if (buffer.length > 0) {
      yield { rows: buffer, lastValue: lastCursorValue };
    }
  }

  // ──────────────────────────────────────────────────────────────────────────
  // ROW HELPERS
  // ──────────────────────────────────────────────────────────────────────────

  getRowId(row: Record<string, any>, _tableName: string): string {
    // Excel rows don't have natural IDs — use first 3 column values
    return Object.values(row).slice(0, 3).join('-');
  }

  // ──────────────────────────────────────────────────────────────────────────
  // INTERNAL — Excel API primitives
  // ──────────────────────────────────────────────────────────────────────────

  /**
   * Splits the composite tableName `<workbookId>:<sheetName>` into parts.
   * Note: sheetName CAN contain colons, so we split on the FIRST colon only.
   */
  private parseTableName(
    tableName: string
  ): { workbookId: string; sheetName: string } | null {
    const idx = tableName.indexOf(':');
    if (idx <= 0) return null;
    return {
      workbookId: tableName.substring(0, idx),
      sheetName: tableName.substring(idx + 1),
    };
  }

  /**
   * Fetches the usedRange dimensions for a sheet without downloading the
   * actual values. Returns the row count, column count, and the parsed
   * last column letter + last row number.
   */
  private async fetchBoundingBox(parsed: {
    workbookId: string;
    sheetName: string;
  }): Promise<{
    rowCount: number;
    columnCount: number;
    lastCol: string;
    lastRow: number;
  } | null> {
    const url =
      `${GRAPH_BASE}/me/drive/items/${parsed.workbookId}` +
      `/workbook/worksheets('${encodeURIComponent(parsed.sheetName)}')` +
      `/usedRange?$select=address,rowCount,columnCount`;

    const res = await this.graphFetch(url);
    if (!res.ok) return null;

    const dim = await res.json();
    if (!dim.address) return null;

    // Parse the right side of the range (e.g. "Sheet1!A1:Z500" → "Z", 500)
    const colonIdx = dim.address.lastIndexOf(':');
    const rightSide = colonIdx >= 0 ? dim.address.substring(colonIdx + 1) : dim.address;
    const match = rightSide.match(/^([A-Z]+)(\d+)$/);
    if (!match) return null;

    return {
      rowCount: dim.rowCount || 0,
      columnCount: dim.columnCount || 0,
      lastCol: match[1],
      lastRow: parseInt(match[2], 10),
    };
  }

  /**
   * Fetches row 1 (the header row) from the sheet. Returns the array of
   * normalized header strings — empty headers are replaced with `Column1`,
   * `Column2`, etc.
   */
  private async fetchHeaders(
    parsed: { workbookId: string; sheetName: string },
    lastCol: string
  ): Promise<string[]> {
    const url =
      `${GRAPH_BASE}/me/drive/items/${parsed.workbookId}` +
      `/workbook/worksheets('${encodeURIComponent(parsed.sheetName)}')` +
      `/range(address='A1:${lastCol}1')?$select=values`;

    const res = await this.graphFetch(url);
    if (!res.ok) return [];

    const data = await res.json();
    const rawHeaders: any[] = data.values?.[0] || [];
    return rawHeaders.map((h, i) => String(h ?? `Column${i + 1}`));
  }

  /**
   * Fetches a chunk of data rows from `startRow` to `endRow` (inclusive)
   * and converts them into row objects keyed by the headers.
   */
  private async fetchRangeChunk(
    parsed: { workbookId: string; sheetName: string },
    startRow: number,
    endRow: number,
    lastCol: string,
    headers: string[]
  ): Promise<Record<string, any>[]> {
    const addr = `A${startRow}:${lastCol}${endRow}`;
    const url =
      `${GRAPH_BASE}/me/drive/items/${parsed.workbookId}` +
      `/workbook/worksheets('${encodeURIComponent(parsed.sheetName)}')` +
      `/range(address='${addr}')?$select=values`;

    const res = await this.graphFetch(url);
    if (!res.ok) {
      throw new Error(
        `[Excel] range fetch ${addr} failed: ${res.status} ${res.statusText}`
      );
    }

    const data = await res.json();
    const values: any[][] = data.values || [];

    return values.map((rowArr: any[]) => {
      const obj: Record<string, any> = {};
      headers.forEach((h: string, i: number) => {
        obj[h] = rowArr[i] ?? null;
      });
      return obj;
    });
  }

  // ──────────────────────────────────────────────────────────────────────────
  // GUARD
  // ──────────────────────────────────────────────────────────────────────────

  private assertConnected(): void {
    if (!this.token) {
      throw new Error('[Excel] Not connected — call connect() first');
    }
  }
}
