// lib/workers/adapters/cloud/dynamodb-adapter.ts
/**
 * AWS DynamoDB Adapter — Capa 1 + Capa 2 (AWS SDK v3 native)
 *
 * Implementación ÚNICA del adapter DynamoDB para el polling pipeline.
 * Extiende `BaseDatabaseAdapter` (el contrato vivo usado por
 * `BasePollingWorker`). El antiguo file standalone con `class DynamoDBAdapter
 * implements DatabaseAdapter` queda superseded por este — esta es la
 * fuente de verdad.
 *
 * ─────────────────────────────────────────────────────────────────
 * CAPA 1 — Adaptive retry + AWS SDK keep-alive
 * ─────────────────────────────────────────────────────────────────
 *
 * DynamoDB no usa wire protocol — todo es HTTPS REST con AWS Signature
 * V4. El equivalente de "pool de conexiones" para REST/AWS es:
 *
 *   1. Keep-alive HTTP (default del agente HTTP del SDK v3)
 *   2. Adaptive retry — `retryMode: 'adaptive'` activa client-side
 *      rate limiting que adapta dinámicamente al throughput de DynamoDB
 *      respetando throttle hints en `ProvisionedThroughputExceededException`
 *   3. `maxAttempts: 5` — sube el budget de retries del default 3
 *
 * Esto reemplaza al manejo manual de throttling. El SDK v3 ya hace
 * exponential backoff con jitter; con `adaptive` además modela el
 * throughput disponible y ralentiza preemptivamente antes de hit 429.
 *
 * ─────────────────────────────────────────────────────────────────
 * CAPA 2 — Native streaming via paginateScan
 * ─────────────────────────────────────────────────────────────────
 *
 * Antes (legacy):
 *   - fetchRows() en loop, NUNCA leía LastEvaluatedKey
 *   - El "cursor" era FilterExpression sobre el timestamp column
 *   - Cada call refetcheaba desde el principio
 *   - La primera page parecía progresar, las siguientes loopeaban
 *
 * Ahora (override `streamRows`):
 *   - 1 query lógica con `paginateScan` de @aws-sdk/lib-dynamodb
 *   - Async iterator nativo sobre páginas, AWS SDK gestiona
 *     ExclusiveStartKey internamente
 *   - Acumulamos items por página en buffers de batchSize y yield
 *   - Backpressure natural via for-await del consumer
 *
 * Bug crítico del legacy resuelto: con FilterExpression, DynamoDB
 * aplica `Limit` ANTES del filtro. Una página de 1000 items podía
 * devolver 50 items filtrados pero AÚN paga RCUs por los 1000. El
 * legacy interpretaba eso como "página pequeña, no hay más datos"
 * y terminaba el sync con data incompleta. paginateScan sigue
 * iterando hasta que LastEvaluatedKey sea undefined, garantizando
 * que recorremos toda la tabla.
 *
 * ─────────────────────────────────────────────────────────────────
 * Compatibilidad
 * ─────────────────────────────────────────────────────────────────
 *   - DynamoDB Tables (provisioned y on-demand)
 *   - DynamoDB Global Tables
 *   - DynamoDB Local (via endpoint override)
 *   - Auth: IAM access key + secret + optional session token (STS)
 *
 * ─────────────────────────────────────────────────────────────────
 * Config (env vars)
 * ─────────────────────────────────────────────────────────────────
 *   DYNAMODB_MAX_RETRIES        — max SDK retries (default 5)
 *   DYNAMODB_TABLE_CONCURRENCY  — heredado del base, default 5
 *
 *   Nota: tableConcurrency=5 significa hasta 5 tablas escaneadas en
 *   paralelo, cada una consumiendo RCUs independientes. Para tablas
 *   provisionadas con poca capacity, bajar DYNAMODB_TABLE_CONCURRENCY=2
 *   para no saturar.
 *
 * ─────────────────────────────────────────────────────────────────
 * Credentials format
 * ─────────────────────────────────────────────────────────────────
 *   {
 *     accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
 *     secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
 *     region: 'us-east-1',
 *     sessionToken: '<optional, for STS temporary credentials>',
 *     endpoint: '<optional, for DynamoDB Local — http://localhost:8000>',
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

// ============================================================================
// TYPES
// ============================================================================

export interface DynamoDBCredentials extends ConnectionCredentials {
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
  /** STS temporary credentials session token (optional) */
  sessionToken?: string;
  /** Endpoint override for DynamoDB Local (optional) */
  endpoint?: string;
}

// ============================================================================
// CONSTANTS
// ============================================================================

const MAX_RETRIES = parseInt(process.env.DYNAMODB_MAX_RETRIES || '5', 10);

/**
 * DynamoDB AttributeType → friendly name mapping.
 * Used in discoverTables to translate the SDK's terse codes (S, N, B...)
 * into types the rest of the pipeline understands.
 */
const DYNAMO_TYPE_MAP: Record<string, string> = {
  S: 'STRING',
  N: 'NUMBER',
  B: 'BINARY',
  SS: 'STRING_SET',
  NS: 'NUMBER_SET',
  BS: 'BINARY_SET',
  M: 'MAP',
  L: 'LIST',
  NULL: 'NULL',
  BOOL: 'BOOLEAN',
};

// ============================================================================
// DYNAMODB ADAPTER
// ============================================================================

export class DynamoDBAdapter extends BaseDatabaseAdapter {
  private client: any = null;
  private docClient: any = null;
  private region: string = '';
  /** Lazy-cached SDK module references — avoids re-importing on every call */
  private clientModule: any = null;
  private libModule: any = null;

  get serviceName(): string {
    return 'AWS DynamoDB';
  }

  // ──────────────────────────────────────────────────────────────────────────
  // LIFECYCLE
  // ──────────────────────────────────────────────────────────────────────────

  /**
   * Creates the DynamoDB client + DocumentClient wrapper.
   * Idempotent: calling connect() twice with the same credentials reuses
   * the existing client.
   *
   * The dynamic `import('...' as string)` pattern is intentional — it
   * keeps the AWS SDK out of the Next.js bundle (webpack treats opaque
   * import strings as runtime-only).
   */
  async connect(credentials: ConnectionCredentials): Promise<void> {
    if (this.client) return; // idempotent

    const creds = credentials as DynamoDBCredentials;

    this.clientModule = await import('@aws-sdk/client-dynamodb' as string) as typeof import('@aws-sdk/client-dynamodb');
    this.libModule = await import('@aws-sdk/lib-dynamodb' as string) as typeof import('@aws-sdk/lib-dynamodb');

    const { DynamoDBClient } = this.clientModule;
    const { DynamoDBDocumentClient } = this.libModule;

    const config: any = {
      region: creds.region,
      credentials: {
        accessKeyId: creds.accessKeyId,
        secretAccessKey: creds.secretAccessKey,
        sessionToken: creds.sessionToken,
      },
      // Capa 1 — adaptive retry budget. The 'adaptive' mode adds client-side
      // rate limiting that backs off proactively before hitting throttle
      // walls. maxAttempts=5 lets us survive transient ProvisionedThroughput-
      // ExceededException without failing the whole sync.
      maxAttempts: MAX_RETRIES,
      retryMode: 'adaptive',
    };

    if (creds.endpoint) {
      config.endpoint = creds.endpoint;
    }

    this.client = new DynamoDBClient(config);
    this.docClient = DynamoDBDocumentClient.from(this.client, {
      // Strip undefined values from input documents — DynamoDB rejects
      // them with a validation error otherwise.
      marshallOptions: { removeUndefinedValues: true },
    });
    this.credentials = creds;
    this.region = creds.region;

    workerLogger.info(
      {
        region: creds.region,
        endpoint: creds.endpoint,
        maxAttempts: MAX_RETRIES,
        retryMode: 'adaptive',
      },
      '✅ [DynamoDB] Client ready'
    );
  }

  /**
   * Drains the underlying HTTP agent. Idempotent.
   */
  async disconnect(): Promise<void> {
    if (this.client) {
      try {
        this.client.destroy();
      } catch (err: any) {
        workerLogger.warn(
          { error: err.message },
          '⚠️ [DynamoDB] Client destroy failed (continuing anyway)'
        );
      }
      this.client = null;
      this.docClient = null;
    }
    this.region = '';
  }

  /**
   * Verifies the credentials work by listing one table. Cheap (~50ms),
   * uses minimal RCU (DescribeTable would cost more).
   */
  async testConnection(): Promise<boolean> {
    if (!this.client) return false;
    try {
      const { ListTablesCommand } = this.clientModule;
      await this.client.send(new ListTablesCommand({ Limit: 1 }));
      return true;
    } catch (err: any) {
      workerLogger.warn(
        { error: err.message },
        '⚠️ [DynamoDB] testConnection failed'
      );
      return false;
    }
  }

  // ──────────────────────────────────────────────────────────────────────────
  // DISCOVERY
  // ──────────────────────────────────────────────────────────────────────────

  async discoverTables(): Promise<TableSchema[]> {
    this.assertConnected();
    const { ListTablesCommand, DescribeTableCommand } = this.clientModule;

    // List ALL tables in the region (paginated)
    const tableNames: string[] = [];
    let lastEvaluatedTableName: string | undefined;

    do {
      const response = await this.client.send(
        new ListTablesCommand({
          ExclusiveStartTableName: lastEvaluatedTableName,
        })
      );
      tableNames.push(...(response.TableNames || []));
      lastEvaluatedTableName = response.LastEvaluatedTableName;
    } while (lastEvaluatedTableName);

    // Cap at 500 to align with the other adapters' TABLES_SAFETY_LIMIT.
    // Real DynamoDB accounts rarely exceed this; if they do, the user can
    // narrow via syncConfig.
    const limited = tableNames.slice(0, 500);
    if (tableNames.length > 500) {
      workerLogger.warn(
        { total: tableNames.length },
        `⚠️ [DynamoDB] Capped discovery at 500 tables (account has ${tableNames.length})`
      );
    }

    const tables: TableSchema[] = [];
    for (const tableName of limited) {
      try {
        const describeResponse = await this.client.send(
          new DescribeTableCommand({ TableName: tableName })
        );
        const table = describeResponse.Table;
        if (!table) continue;

        // Translate KeySchema + AttributeDefinitions into our column shape.
        // Note: DynamoDB AttributeDefinitions ONLY contain the key attributes
        // (hash + range), NOT all document fields. The full schema is
        // dynamic and is inferred at sync time from the first batch by
        // createStreamingFetcher in BasePollingWorker.
        const columns = (table.AttributeDefinitions || []).map((attr: any) => ({
          name: attr.AttributeName,
          type: DYNAMO_TYPE_MAP[attr.AttributeType] || attr.AttributeType,
          nullable: !table.KeySchema?.some(
            (k: any) => k.AttributeName === attr.AttributeName
          ),
          isPrimaryKey: table.KeySchema?.some(
            (k: any) => k.AttributeName === attr.AttributeName && k.KeyType === 'HASH'
          ),
        }));

        // Detect a likely timestamp attribute. DynamoDB has no native concept
        // of "modified at", so we look for common naming conventions.
        const possibleTimestamps = [
          'updatedAt', 'updated_at', 'modifiedAt', 'modified_at',
          'createdAt', 'created_at',
        ];
        const suggestedTimestamp = possibleTimestamps.find(name =>
          columns.some((c: any) => c.name.toLowerCase() === name.toLowerCase())
        );

        // The Sort Key (RANGE) is a natural sequence cursor when numeric.
        const sortKey = table.KeySchema?.find((k: any) => k.KeyType === 'RANGE');

        tables.push({
          tableName,
          schema: this.region,
          columns,
          // ItemCount from DescribeTable is eventually consistent (updated
          // by AWS every ~6 hours) but accurate enough for the COPY threshold
          // dispatch in Capa 4.
          estimatedRows: table.ItemCount || 0,
          hasTimestampColumn: !!suggestedTimestamp,
          suggestedTimestampColumn: suggestedTimestamp,
          hasSequenceColumn: !!sortKey,
          suggestedSequenceColumn: sortKey?.AttributeName,
        });
      } catch (err: any) {
        workerLogger.warn(
          { tableName, error: err.message },
          `⚠️ [DynamoDB] Skipping table ${tableName}`
        );
      }
    }

    workerLogger.info(
      {
        count: tables.length,
        totalRows: tables.reduce((s, t) => s + t.estimatedRows, 0),
      },
      '📊 [DynamoDB] Tables discovered with row counts'
    );

    return tables;
  }

  // ──────────────────────────────────────────────────────────────────────────
  // STATS / METADATA
  // ──────────────────────────────────────────────────────────────────────────

  /**
   * Eventual-consistent row count from DescribeTable.ItemCount.
   * AWS updates this stat every ~6 hours, so it's approximate but free
   * (no extra RCU consumption). Good enough for the COPY threshold and
   * for UI display.
   */
  async getRowCount(tableName: string, _schema?: string): Promise<number> {
    this.assertConnected();
    try {
      const { DescribeTableCommand } = this.clientModule;
      const response = await this.client.send(
        new DescribeTableCommand({ TableName: tableName })
      );
      return response.Table?.ItemCount || 0;
    } catch (err: any) {
      workerLogger.warn(
        { table: tableName, error: err.message },
        '⚠️ [DynamoDB] getRowCount failed'
      );
      return 0;
    }
  }

  async getTableAggregations(
    tableName: string,
    _columns: any[],
    _schema?: string
  ): Promise<string> {
    this.assertConnected();
    const lines: string[] = [];

    try {
      const { DescribeTableCommand } = this.clientModule;
      const { ScanCommand } = this.libModule;

      const describeResponse = await this.client.send(
        new DescribeTableCommand({ TableName: tableName })
      );
      const table = describeResponse.Table;
      if (!table) return 'Table info unavailable';

      lines.push(`**Total Items:** ${(table.ItemCount || 0).toLocaleString()}`);
      lines.push(`**Table Size:** ${this.formatBytes(table.TableSizeBytes || 0)}`);
      lines.push(`**Table Status:** ${table.TableStatus}`);

      const hashKey = table.KeySchema?.find((k: any) => k.KeyType === 'HASH');
      const rangeKey = table.KeySchema?.find((k: any) => k.KeyType === 'RANGE');
      if (hashKey) lines.push(`**Partition Key:** ${hashKey.AttributeName}`);
      if (rangeKey) lines.push(`**Sort Key:** ${rangeKey.AttributeName}`);

      const billingMode = table.BillingModeSummary?.BillingMode || 'PROVISIONED';
      lines.push(`**Billing Mode:** ${billingMode}`);

      if (table.GlobalSecondaryIndexes?.length) {
        lines.push(`**Global Secondary Indexes:** ${table.GlobalSecondaryIndexes.length}`);
      }

      // Sample data analysis — small Scan to infer attribute types
      // present across the first 100 items.
      const scanResponse = await this.docClient.send(
        new ScanCommand({ TableName: tableName, Limit: 100 })
      );

      if (scanResponse.Items && scanResponse.Items.length > 0) {
        const attributeTypes: Record<string, Set<string>> = {};
        for (const item of scanResponse.Items as Record<string, any>[]) {
          for (const [key, value] of Object.entries(item)) {
            if (!attributeTypes[key]) attributeTypes[key] = new Set();
            attributeTypes[key].add(typeof value);
          }
        }

        lines.push('');
        lines.push(`**Discovered Attributes (from ${scanResponse.Items.length} samples):**`);
        for (const [attr, types] of Object.entries(attributeTypes).slice(0, 15)) {
          lines.push(`- ${attr}: ${Array.from(types).join(', ')}`);
        }

        // Numeric attribute stats from sample
        const numericAttrs = Object.keys(attributeTypes).filter(
          k => attributeTypes[k].has('number')
        );
        for (const attr of numericAttrs.slice(0, 5)) {
          const values = (scanResponse.Items as Record<string, any>[])
            .map((item: Record<string, any>) => item[attr])
            .filter((v: unknown): v is number => typeof v === 'number');
          if (values.length > 0) {
            const min = Math.min(...values);
            const max = Math.max(...values);
            const avg = (values.reduce((a, b) => a + b, 0) / values.length).toFixed(2);
            lines.push(`**${attr}:** min=${min}, max=${max}, avg=${avg} (from sample)`);
          }
        }
      }
    } catch (err: any) {
      workerLogger.error(
        { table: tableName, error: err.message },
        '❌ [DynamoDB] Aggregations failed'
      );
      return 'Aggregations unavailable';
    }

    return lines.join('\n') || 'No aggregations available';
  }

  async getSampleRows(
    tableName: string,
    _schema?: string,
    limit: number = 5
  ): Promise<Record<string, any>[]> {
    this.assertConnected();
    try {
      const { ScanCommand } = this.libModule;
      const response = await this.docClient.send(
        new ScanCommand({
          TableName: tableName,
          Limit: Math.min(limit, 100),
        })
      );
      return (response.Items || []).map((item: Record<string, any>) => this.safeRow(item));
    } catch (err: any) {
      workerLogger.warn(
        { table: tableName, error: err.message },
        '⚠️ [DynamoDB] Sample rows failed'
      );
      return [];
    }
  }

  /**
   * Fetches the most recent items by scanning + filtering on a timestamp
   * attribute. DynamoDB Scan doesn't guarantee order, so we sort client-side
   * AFTER the scan completes — only viable for small `limit` values (<1000).
   * For full sync of large tables, streamRows() is the path.
   */
  async fetchRecentRows(config: {
    tableName: string;
    schema?: string;
    limit: number;
    timestampColumn?: string;
    freshnessDate?: string;
  }): Promise<Record<string, any>[]> {
    this.assertConnected();
    const { tableName, limit, timestampColumn, freshnessDate } = config;

    try {
      const { ScanCommand } = this.libModule;
      let command: any;

      if (timestampColumn && freshnessDate) {
        command = new ScanCommand({
          TableName: tableName,
          FilterExpression: '#ts >= :freshDate',
          ExpressionAttributeNames: { '#ts': timestampColumn },
          ExpressionAttributeValues: { ':freshDate': freshnessDate },
          Limit: limit,
        });
      } else {
        command = new ScanCommand({
          TableName: tableName,
          Limit: limit,
        });
      }

      const response = await this.docClient.send(command);
      const rows = (response.Items || []).map((item: Record<string, any>) =>
        this.safeRow(item)
      );

      // Client-side sort by timestamp DESC if we have one
      if (timestampColumn && rows.length > 0) {
        rows.sort((a: Record<string, any>, b: Record<string, any>) => {
          const aVal = a[timestampColumn];
          const bVal = b[timestampColumn];
          if (aVal && bVal) return String(bVal).localeCompare(String(aVal));
          return 0;
        });
      }

      return rows;
    } catch (err: any) {
      workerLogger.warn(
        { table: tableName, error: err.message },
        '⚠️ [DynamoDB] Fetch recent failed'
      );
      return [];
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
    const { ScanCommand } = this.libModule;
    const limit = config.limit || 1000;

    let command: any;

    if (config.strategy === 'timestamp' && config.timestampColumn && config.lastValue) {
      command = new ScanCommand({
        TableName: config.tableName,
        FilterExpression: '#ts > :lastValue',
        ExpressionAttributeNames: { '#ts': config.timestampColumn },
        ExpressionAttributeValues: { ':lastValue': config.lastValue },
        Limit: limit,
      });
    } else if (config.strategy === 'sequence' && config.sequenceColumn && config.lastValue) {
      command = new ScanCommand({
        TableName: config.tableName,
        FilterExpression: '#seq > :lastValue',
        ExpressionAttributeNames: { '#seq': config.sequenceColumn },
        ExpressionAttributeValues: { ':lastValue': Number(config.lastValue) },
        Limit: limit,
      });
    } else {
      command = new ScanCommand({
        TableName: config.tableName,
        Limit: limit,
      });
    }

    const response = await this.docClient.send(command);
    const rows = (response.Items || []).map((item: Record<string, any>) =>
      this.safeRow(item)
    );

    let lastValue: string | number | null = config.lastValue || null;
    if (rows.length > 0) {
      const lastRow = rows[rows.length - 1];
      if (config.timestampColumn && lastRow[config.timestampColumn] != null) {
        lastValue = lastRow[config.timestampColumn];
      } else if (config.sequenceColumn && lastRow[config.sequenceColumn] != null) {
        lastValue = lastRow[config.sequenceColumn];
      }
    }

    return {
      rows,
      lastValue,
      hasMore: !!response.LastEvaluatedKey,
    };
  }

  // ──────────────────────────────────────────────────────────────────────────
  // CAPA 2 EQUIVALENT — Native streaming via paginateScan
  // ──────────────────────────────────────────────────────────────────────────

  /**
   * Native streaming override. Uses AWS SDK v3's `paginateScan` async
   * iterator to walk a Scan operation page by page, accumulating items
   * into application-level batches and yielding them.
   *
   * Why this is faster (and CORRECT) vs the default loop-fetchRows:
   *
   *   • Default impl: each fetchRows() call starts a NEW Scan from the
   *     beginning. The legacy never read LastEvaluatedKey, so the cursor
   *     was a manual `FilterExpression: ts > lastValue` that loses ties
   *     and pays full RCU per call.
   *
   *   • This impl: 1 logical Scan that paginates internally via
   *     ExclusiveStartKey (handled by the SDK). Each page costs RCUs
   *     proportional to the items it contains, no re-scanning. The
   *     SDK's adaptive retry handles ProvisionedThroughputExceededException
   *     transparently with proactive backoff.
   *
   * Important detail about Limit + FilterExpression:
   *   When both are present, DynamoDB applies `Limit` BEFORE the filter.
   *   A page with Limit=500 and a restrictive filter may return only 50
   *   items but still consume 500 items worth of RCU. paginateScan keeps
   *   iterating until LastEvaluatedKey is undefined, so we don't stop
   *   prematurely on small filtered pages — we just yield batches as
   *   soon as our buffer fills, regardless of which DynamoDB page they
   *   came from.
   *
   * RAM profile:
   *   Each paginateScan iteration produces one page. We iterate items
   *   one at a time into a buffer of `config.batchSize`, yielding when
   *   full. The page itself is held by the SDK temporarily but released
   *   between iterations. Total RAM in flight: ~1× batchSize + ~1 page.
   *   For batchSize=500 and pageSize=1000, that's well under 5MB.
   */
  async *streamRows(config: StreamRowsConfig): AsyncIterable<RowBatch> {
    this.assertConnected();
    const { paginateScan } = this.libModule;

    // Build the Scan input. For timestamp/sequence strategies we attach
    // a FilterExpression — DynamoDB pays RCU for the full scan but
    // returns only matching items. For full_scan we leave it bare.
    //
    // Note: pageSize is intentionally larger than batchSize because of
    // the Limit-before-filter behavior — we want each DynamoDB page to
    // surface enough items AFTER filtering to fill our application
    // batch in 1-2 pages, not 10. 2× batchSize is a conservative
    // multiplier; restrictive filters may need higher.
    const scanInput: any = {
      TableName: config.tableName,
    };

    if (config.strategy === 'timestamp' && config.timestampColumn && config.lastValue) {
      scanInput.FilterExpression = '#ts > :lastValue';
      scanInput.ExpressionAttributeNames = { '#ts': config.timestampColumn };
      scanInput.ExpressionAttributeValues = { ':lastValue': config.lastValue };
    } else if (config.strategy === 'sequence' && config.sequenceColumn && config.lastValue) {
      scanInput.FilterExpression = '#seq > :lastValue';
      scanInput.ExpressionAttributeNames = { '#seq': config.sequenceColumn };
      scanInput.ExpressionAttributeValues = { ':lastValue': Number(config.lastValue) };
    }

    const paginator = paginateScan(
      {
        client: this.docClient,
        pageSize: config.batchSize * 2,
      },
      scanInput
    );

    let buffer: Record<string, any>[] = [];
    let lastCursorValue: string | number | null = config.lastValue ?? null;
    let totalYielded = 0;

    // Pagination loop — terminates when paginateScan exhausts the scan
    // OR when we hit the maxRows budget. The SDK handles ExclusiveStartKey
    // internally, we just consume pages.
    for await (const page of paginator as AsyncIterable<{ Items?: Record<string, any>[] }>) {
      const items = page.Items || [];
      if (items.length === 0) continue;

      for (const item of items) {
        // Track cursor for cross-run resume. For incremental syncs with
        // a timestamp/sequence column, we persist the latest seen value.
        if (config.timestampColumn) {
          const ts = item[config.timestampColumn];
          if (ts != null) lastCursorValue = ts;
        } else if (config.sequenceColumn) {
          const seq = item[config.sequenceColumn];
          if (seq != null) lastCursorValue = seq;
        }

        buffer.push(this.safeRow(item));

        if (buffer.length >= config.batchSize) {
          yield { rows: buffer, lastValue: lastCursorValue };
          totalYielded += buffer.length;
          buffer = [];

          if (totalYielded >= config.maxRows) {
            return; // hit budget cap, stop iterating
          }
        }
      }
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
    const idKeys = ['pk', 'PK', 'id', 'ID', 'uuid', 'UUID'];
    for (const key of idKeys) {
      if (row[key] !== undefined) {
        const skKeys = ['sk', 'SK', 'sortKey'];
        for (const skKey of skKeys) {
          if (row[skKey] !== undefined) {
            return `${row[key]}#${row[skKey]}`;
          }
        }
        return String(row[key]);
      }
    }
    return JSON.stringify(row).substring(0, 100);
  }

  /**
   * Sanitiza valores para serialización JSON segura.
   *
   * Cambios respecto al legacy:
   *   • Buffer/Uint8Array → base64 COMPLETO (legacy lo truncaba a 100 chars + "...")
   *   • Object → preservado tal cual (legacy lo truncaba a 500 chars con
   *     JSON.stringify, perdiendo Maps/Lists complejos). El writer ya
   *     hace jsonb-encoding correcto downstream.
   *   • bigint → string (preserva precisión)
   *   • Date → ISO string (DocumentClient puede devolver Date para algunos types)
   */
  private safeRow(row: Record<string, any>): Record<string, any> {
    const safe: Record<string, any> = {};
    for (const [key, value] of Object.entries(row)) {
      if (value === null || value === undefined) {
        safe[key] = null;
      } else if (value instanceof Date) {
        safe[key] = value.toISOString();
      } else if (Buffer.isBuffer(value)) {
        safe[key] = value.toString('base64');
      } else if (value instanceof Uint8Array) {
        safe[key] = Buffer.from(value).toString('base64');
      } else if (typeof value === 'bigint') {
        safe[key] = value.toString();
      } else {
        // Maps, Lists, Sets — pass through, the writer jsonb-encodes them
        safe[key] = value;
      }
    }
    return safe;
  }

  private formatBytes(bytes: number): string {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  }

  // ──────────────────────────────────────────────────────────────────────────
  // INTERNAL
  // ──────────────────────────────────────────────────────────────────────────

  private assertConnected(): void {
    if (!this.client || !this.docClient) {
      throw new Error('[DynamoDB] Client not initialized — call connect() first');
    }
  }
}
