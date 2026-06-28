// lib/workers/adapters/cloud/s3-adapter.ts
/**
 * Amazon S3 Adapter — object storage source for the polling pipeline.
 *
 * Extends `BaseDatabaseAdapter` (the contract used by `BasePollingWorker`),
 * so it reuses the generic discovery UI, sync enqueue, dataset-writer
 * (REPLACE mode) and credential decryption for free.
 *
 * Mapping model (Foundry-style): a PREFIX (folder) under the bucket = one
 * dataset. Each parseable file under it is a partition; rows are concatenated.
 *
 *   discoverTables()  → one TableSchema per prefix (columns peeked from the
 *                       first file under it).
 *   streamRows()      → walks every file under the prefix, parses it (CSV /
 *                       JSON / JSONL) and yields row batches. Constant RAM
 *                       (one file in flight).
 *   fetchRows()       → reads the first file under the prefix up to `limit`
 *                       (sample / preview path).
 *
 * Supported formats: CSV, JSON (array), JSONL/NDJSON. Parquet is deferred.
 */

import crypto from 'crypto';
import {
  BaseDatabaseAdapter,
  ConnectionCredentials,
  TableSchema,
  FetchResult,
  RowBatch,
  StreamRowsConfig,
  PollingStrategy,
} from '@/lib/workers/polling/base-polling-worker';
import { workerLogger } from '@/lib/logger';
import {
  S3SourceCreds,
  parseBucketUrl,
  loadS3Sdk,
  buildS3Client,
  listDatasetPrefixes,
  listFilesUnderPrefix,
  getObjectText,
  parseObject,
  inferColumns,
} from './s3-source';

const TABLES_SAFETY_LIMIT = 500;

export class S3Adapter extends BaseDatabaseAdapter {
  private client: any = null;
  private sdk: any = null;
  private bucket = '';
  private basePrefix = '';

  get serviceName(): string {
    return 'Amazon S3';
  }

  async connect(credentials: ConnectionCredentials): Promise<void> {
    this.credentials = credentials;
    const creds = credentials as S3SourceCreds;

    const { bucket, prefix } = parseBucketUrl(creds.url);
    if (!bucket) {
      throw new Error('[S3] No bucket found in the source URL (expected s3://bucket/prefix/).');
    }
    this.bucket = bucket;
    this.basePrefix = prefix;

    this.sdk = await loadS3Sdk();
    this.client = buildS3Client(this.sdk, creds);

    workerLogger.info({ bucket, prefix }, '✅ [S3] Connected');
  }

  async disconnect(): Promise<void> {
    try { this.client?.destroy?.(); } catch { /* noop */ }
    this.client = null;
  }

  async testConnection(): Promise<boolean> {
    if (!this.client) return false;
    try {
      await this.client.send(new this.sdk.HeadBucketCommand({ Bucket: this.bucket }));
      return true;
    } catch {
      return false;
    }
  }

  // ──────────────────────────────────────────────────────────────────────────
  // DISCOVERY — one "table" per prefix (dataset), columns peeked from 1st file
  // ──────────────────────────────────────────────────────────────────────────

  async discoverTables(): Promise<TableSchema[]> {
    this.assertConnected();
    const tables: TableSchema[] = [];

    let prefixes: string[] = [];
    try {
      prefixes = await listDatasetPrefixes(this.client, this.sdk, this.bucket, this.basePrefix);
    } catch (err: any) {
      workerLogger.error({ error: err.message }, '❌ [S3] Prefix listing failed');
      return [];
    }

    for (const prefix of prefixes.slice(0, TABLES_SAFETY_LIMIT)) {
      let columns: TableSchema['columns'] = [];
      try {
        const files = await listFilesUnderPrefix(this.client, this.sdk, this.bucket, prefix, { maxFiles: 1 });
        if (files[0]) {
          // Peek the first 64 KB — enough for the CSV header / first JSON rows.
          const text = await getObjectText(this.client, this.sdk, this.bucket, files[0].Key, { range: 'bytes=0-65535' });
          columns = inferColumns(parseObject(files[0].Key, text));
        }
      } catch {
        /* column inference is best-effort — the sync infers schema from real data */
      }

      tables.push({
        tableName: prefix || '/',
        schema: this.bucket,
        columns,
        estimatedRows: 0,
        hasTimestampColumn: false,
        hasSequenceColumn: false,
      });
    }

    workerLogger.info(
      { bucket: this.bucket, datasets: tables.length },
      '📊 [S3] Prefixes discovered'
    );
    return tables;
  }

  // ──────────────────────────────────────────────────────────────────────────
  // FETCH (single batch) — reads the first file under the prefix up to `limit`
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
    const prefix = config.tableName === '/' ? '' : config.tableName;
    const files = await listFilesUnderPrefix(this.client, this.sdk, this.bucket, prefix, { maxFiles: 1 });
    if (!files[0]) return { rows: [], lastValue: null, hasMore: false };

    const text = await getObjectText(this.client, this.sdk, this.bucket, files[0].Key);
    const records = parseObject(files[0].Key, text);
    const limit = config.limit || 1000;
    return {
      rows: records.slice(0, limit),
      lastValue: null,
      hasMore: records.length > limit,
    };
  }

  // ──────────────────────────────────────────────────────────────────────────
  // STREAM — walks every file under the prefix, yields batches (constant RAM)
  // ──────────────────────────────────────────────────────────────────────────

  async *streamRows(config: StreamRowsConfig): AsyncIterable<RowBatch> {
    this.assertConnected();
    const prefix = config.tableName === '/' ? '' : config.tableName;
    const files = await listFilesUnderPrefix(this.client, this.sdk, this.bucket, prefix);

    let buffer: Record<string, any>[] = [];
    let total = 0;
    let lastKey: string | null = null;

    for (const file of files) {
      if (total >= config.maxRows) break;

      let records: Record<string, any>[] = [];
      try {
        const text = await getObjectText(this.client, this.sdk, this.bucket, file.Key);
        records = parseObject(file.Key, text);
      } catch (err: any) {
        workerLogger.warn({ key: file.Key, error: err.message }, '⚠️ [S3] Skipping unreadable object');
        continue;
      }

      lastKey = file.Key;
      for (const rec of records) {
        buffer.push(rec);
        if (buffer.length >= config.batchSize) {
          yield { rows: buffer, lastValue: lastKey };
          total += buffer.length;
          buffer = [];
          if (total >= config.maxRows) return;
        }
      }
    }

    if (buffer.length > 0) {
      yield { rows: buffer, lastValue: lastKey };
    }
  }

  // ──────────────────────────────────────────────────────────────────────────
  // ROW IDENTITY — objects have no natural PK; hash the row content
  // ──────────────────────────────────────────────────────────────────────────

  getRowId(row: Record<string, any>, _tableName: string): string {
    return crypto.createHash('md5').update(JSON.stringify(row)).digest('hex');
  }

  private assertConnected(): void {
    if (!this.client) {
      throw new Error('[S3] Not connected — call connect() first');
    }
  }
}
