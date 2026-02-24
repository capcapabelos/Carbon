// lib/workers/polling/azure-polling-worker.ts
/**
 * Microsoft Azure Polling Worker
 *
 * Syncs Azure Cosmos DB containers via REST API.
 * Each container becomes a dataset (like a DB table).
 *
 * DISCOVERY: Lists containers in the configured database
 * SYNC:      Fetches documents from each selected container → writes to datasets
 *
 * Credentials:
 *   - CosmosDB SharedKey: account + key + database
 *   - Azure Monitor OAuth2: clientId + clientSecret + tenantId (future)
 */

import {
  BasePollingWorker,
  BaseDatabaseAdapter,
  ConnectionCredentials,
  TableSchema,
  FetchResult,
  PollingStrategy,
} from './base-polling-worker';
import { POLLING_QUEUE_NAMES } from '@/lib/queues/polling-definitions';
import { workerLogger } from '@/lib/logger';
import crypto from 'crypto';

// ============================================================================
// CREDENTIALS
// ============================================================================

interface AzureCredentials extends ConnectionCredentials {
  // CosmosDB SharedKey
  account?: string;
  key?: string;
  database?: string;
  // Azure Monitor OAuth2
  clientId?: string;
  clientSecret?: string;
  tenantId?: string;
}

// ============================================================================
// COSMOS DB AUTH HELPER
// ============================================================================

function cosmosAuthToken(
  verb: string, resourceType: string, resourceLink: string,
  dateStr: string, masterKey: string
): string {
  const text = `${verb}\n${resourceType}\n${resourceLink}\n${dateStr.toLowerCase()}\n\n`;
  const keyBuf = Buffer.from(masterKey, 'base64');
  const hmac = crypto.createHmac('sha256', keyBuf);
  hmac.update(Buffer.from(text, 'utf8'));
  const signature = hmac.digest('base64');
  return encodeURIComponent(`type=master&ver=1.0&sig=${signature}`);
}

// ============================================================================
// AZURE / COSMOS DB ADAPTER
// ============================================================================

class AzureCosmosAdapter extends BaseDatabaseAdapter {
  private account: string = '';
  private key: string = '';
  private database: string = '';

  get serviceName(): string {
    return 'Microsoft Azure (CosmosDB)';
  }

  private get baseUrl(): string {
    return `https://${this.account}.documents.azure.com`;
  }

  private authHeaders(verb: string, resourceType: string, resourceLink: string): Record<string, string> {
    const dateStr = new Date().toUTCString();
    return {
      'Authorization': cosmosAuthToken(verb, resourceType, resourceLink, dateStr, this.key),
      'x-ms-version': '2018-12-31',
      'x-ms-date': dateStr,
      'Content-Type': 'application/json',
    };
  }

  async connect(credentials: AzureCredentials): Promise<void> {
    if (!credentials.account || !credentials.key || !credentials.database) {
      throw new Error('CosmosDB requires account, key, and database');
    }
    this.account = credentials.account;
    this.key = credentials.key;
    this.database = credentials.database;
    this.credentials = credentials;
    workerLogger.info({ account: this.account, database: this.database }, '✅ [Azure] Connected');
  }

  async disconnect(): Promise<void> {
    this.account = '';
    this.key = '';
    this.database = '';
  }

  async testConnection(): Promise<boolean> {
    try {
      const resourceLink = `dbs/${this.database}`;
      const headers = this.authHeaders('get', 'db', resourceLink);
      const res = await fetch(`${this.baseUrl}/${resourceLink}`, { headers });
      // 200 = exists, 401 with correct endpoint = auth issue but reachable
      return res.ok || res.status === 401;
    } catch {
      return false;
    }
  }

  async discoverTables(): Promise<TableSchema[]> {
    const tables: TableSchema[] = [];

    try {
      const resourceLink = `dbs/${this.database}`;
      const headers = this.authHeaders('get', 'colls', resourceLink);
      const res = await fetch(`${this.baseUrl}/${resourceLink}/colls`, { headers });

      if (!res.ok) {
        workerLogger.warn({ status: res.status }, '⚠️ [Azure] Failed to list containers');
        return [];
      }

      const data = await res.json();
      const containers: any[] = data.DocumentCollections || [];

      for (const container of containers) {
        tables.push({
          tableName: container.id,
          schema: this.database,
          columns: [
            { name: 'id', type: 'STRING', nullable: false, isPrimaryKey: true },
            { name: '_ts', type: 'INTEGER', nullable: false, isPrimaryKey: false },
          ],
          estimatedRows: 0,
          hasTimestampColumn: true,
          suggestedTimestampColumn: '_ts',
          hasSequenceColumn: false,
        });
      }

      workerLogger.info({ count: tables.length }, '📊 [Azure] Containers discovered');
    } catch (err: any) {
      workerLogger.error({ error: err.message }, '❌ [Azure] Discovery failed');
    }

    return tables;
  }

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
    const limit = config.limit || 1000;
    const container = config.tableName;
    const resourceLink = `dbs/${this.database}/colls/${container}`;

    try {
      // Use SQL query API for CosmosDB
      let query = 'SELECT * FROM c';
      const parameters: any[] = [];

      if (config.strategy === 'timestamp' && config.lastValue) {
        // _ts is epoch seconds in CosmosDB
        query = 'SELECT * FROM c WHERE c._ts > @lastTs ORDER BY c._ts ASC';
        parameters.push({ name: '@lastTs', value: Number(config.lastValue) });
      }

      const dateStr = new Date().toUTCString();
      const headers: Record<string, string> = {
        'Authorization': cosmosAuthToken('post', 'docs', resourceLink, dateStr, this.key),
        'x-ms-version': '2018-12-31',
        'x-ms-date': dateStr,
        'Content-Type': 'application/query+json',
        'x-ms-documentdb-isquery': 'True',
        'x-ms-max-item-count': String(limit),
        'x-ms-documentdb-query-enablecrosspartition': 'True',
      };

      const res = await fetch(`${this.baseUrl}/${resourceLink}/docs`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ query, parameters }),
      });

      if (!res.ok) {
        throw new Error(`CosmosDB query ${res.status}`);
      }

      const data = await res.json();
      const documents: any[] = data.Documents || [];

      // Strip system properties
      const rows = documents.map(doc => {
        const clean: Record<string, any> = {};
        for (const [k, v] of Object.entries(doc)) {
          if (!k.startsWith('_') || k === '_ts') clean[k] = v;
        }
        return clean;
      });

      let lastValue: string | number | null = config.lastValue || null;
      if (rows.length > 0) {
        const lastRow = rows[rows.length - 1];
        if (lastRow._ts) lastValue = lastRow._ts;
      }

      return {
        rows,
        lastValue,
        hasMore: documents.length >= limit,
      };
    } catch (err: any) {
      workerLogger.error({ container, error: err.message }, '❌ [Azure] Fetch failed');
      return { rows: [], lastValue: null, hasMore: false };
    }
  }

  getRowId(row: Record<string, any>, tableName: string): string {
    return row.id || Object.values(row).slice(0, 3).join('-');
  }

  async hasChangesSince(
    tableName: string, schema?: string, timestampColumn?: string, lastSync?: string
  ): Promise<boolean> {
    if (!lastSync) return true;

    try {
      const container = tableName;
      const resourceLink = `dbs/${this.database}/colls/${container}`;
      const lastTs = Math.floor(new Date(lastSync).getTime() / 1000);

      const dateStr = new Date().toUTCString();
      const headers: Record<string, string> = {
        'Authorization': cosmosAuthToken('post', 'docs', resourceLink, dateStr, this.key),
        'x-ms-version': '2018-12-31',
        'x-ms-date': dateStr,
        'Content-Type': 'application/query+json',
        'x-ms-documentdb-isquery': 'True',
        'x-ms-max-item-count': '1',
        'x-ms-documentdb-query-enablecrosspartition': 'True',
      };

      const res = await fetch(`${this.baseUrl}/${resourceLink}/docs`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          query: 'SELECT VALUE COUNT(1) FROM c WHERE c._ts > @ts',
          parameters: [{ name: '@ts', value: lastTs }],
        }),
      });

      if (!res.ok) return true; // Assume changes on error
      const data = await res.json();
      return (data.Documents?.[0] || 0) > 0;
    } catch {
      return true;
    }
  }
}

// ============================================================================
// AZURE POLLING WORKER
// ============================================================================

export class AzurePollingWorker extends BasePollingWorker {
  get queueName(): string {
    return POLLING_QUEUE_NAMES.AZURE_POLLING;
  }

  get serviceType(): string {
    return 'azure';
  }

  createAdapter(): BaseDatabaseAdapter {
    return new AzureCosmosAdapter();
  }
}

export function createAzurePollingWorker(): AzurePollingWorker {
  return new AzurePollingWorker();
}

export default createAzurePollingWorker;