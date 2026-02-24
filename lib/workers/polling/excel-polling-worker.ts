// lib/workers/polling/excel-polling-worker.ts
/**
 * Microsoft Excel Polling Worker
 *
 * Syncs Excel workbook sheets from OneDrive via Microsoft Graph API.
 * Each sheet becomes a dataset (like a DB table).
 *
 * DISCOVERY: Lists .xlsx files in user's OneDrive → lists worksheets per file
 * SYNC:      Fetches usedRange from each selected sheet → writes rows to datasets
 *
 * Credentials: accessToken (direct) OR clientId + clientSecret + tenantId (app)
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

// ============================================================================
// CREDENTIALS
// ============================================================================

interface ExcelCredentials extends ConnectionCredentials {
  accessToken?: string;
  clientId?: string;
  clientSecret?: string;
  tenantId?: string;
}

// ============================================================================
// EXCEL ADAPTER (Microsoft Graph API)
// ============================================================================

class ExcelAdapter extends BaseDatabaseAdapter {
  private token: string | null = null;

  get serviceName(): string {
    return 'Microsoft Excel';
  }

  async connect(credentials: ExcelCredentials): Promise<void> {
    this.credentials = credentials;
    this.token = await this.getToken(credentials);
    if (!this.token) throw new Error('Failed to obtain Microsoft Graph token');
    workerLogger.info({}, '✅ [Excel] Connected to Microsoft Graph');
  }

  async disconnect(): Promise<void> {
    this.token = null;
  }

  async testConnection(): Promise<boolean> {
    if (!this.token) return false;
    try {
      const res = await fetch('https://graph.microsoft.com/v1.0/me/drive', {
        headers: { 'Authorization': `Bearer ${this.token}` },
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  async discoverTables(): Promise<TableSchema[]> {
    if (!this.token) return [];
    const tables: TableSchema[] = [];

    try {
      // Search for Excel files
      const res = await fetch(
        `https://graph.microsoft.com/v1.0/me/drive/root/search(q='.xlsx')?$select=id,name,size,lastModifiedDateTime&$top=20`,
        { headers: { 'Authorization': `Bearer ${this.token}` } }
      );
      if (!res.ok) return [];

      const data = await res.json();
      const files = data.value || [];

      for (const file of files.slice(0, 10)) {
        try {
          const sheetsRes = await fetch(
            `https://graph.microsoft.com/v1.0/me/drive/items/${file.id}/workbook/worksheets`,
            { headers: { 'Authorization': `Bearer ${this.token}` } }
          );
          if (!sheetsRes.ok) continue;

          const sheetsData = await sheetsRes.json();
          for (const sheet of (sheetsData.value || [])) {
            // Composite name: workbookId:sheetName
            tables.push({
              tableName: `${file.id}:${sheet.name}`,
              schema: file.name,
              columns: [],
              estimatedRows: 0,
              hasTimestampColumn: false,
              hasSequenceColumn: false,
            });
          }
        } catch {
          // Skip inaccessible workbooks
        }
      }
    } catch (err: any) {
      workerLogger.error({ error: err.message }, '❌ [Excel] Discovery failed');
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
    if (!this.token) return { rows: [], lastValue: null, hasMore: false };

    const [workbookId, sheetName] = config.tableName.split(':', 2);
    if (!workbookId || !sheetName) return { rows: [], lastValue: null, hasMore: false };

    const limit = config.limit || 1000;

    try {
      const rangeUrl = `https://graph.microsoft.com/v1.0/me/drive/items/${workbookId}/workbook/worksheets('${encodeURIComponent(sheetName)}')/usedRange`;
      const res = await fetch(rangeUrl, {
        headers: { 'Authorization': `Bearer ${this.token}` },
      });

      if (!res.ok) {
        throw new Error(`Graph API ${res.status}`);
      }

      const range = await res.json();
      const values: any[][] = range.values || [];
      if (values.length <= 1) return { rows: [], lastValue: null, hasMore: false };

      // First row = headers
      const headers = values[0].map((h: any, i: number) => String(h || `Column${i + 1}`));
      const dataRows = values.slice(1, 1 + limit);

      const rows = dataRows.map((row: any[]) => {
        const obj: Record<string, any> = {};
        headers.forEach((h: string, i: number) => {
          obj[h] = row[i] ?? null;
        });
        return obj;
      });

      return {
        rows,
        lastValue: rows.length.toString(),
        hasMore: values.length - 1 > limit,
      };
    } catch (err: any) {
      workerLogger.error({ sheet: config.tableName, error: err.message }, '❌ [Excel] Fetch failed');
      return { rows: [], lastValue: null, hasMore: false };
    }
  }

  getRowId(row: Record<string, any>, tableName: string): string {
    // Excel rows don't have natural IDs; use index or first columns
    return Object.values(row).slice(0, 3).join('-');
  }

  // ── Token helper ──
  private async getToken(credentials: ExcelCredentials): Promise<string | null> {
    if (credentials.accessToken) return credentials.accessToken;

    const { clientId, clientSecret, tenantId = 'common' } = credentials;
    if (!clientId || !clientSecret) return null;

    try {
      const res = await fetch(`https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: clientId, client_secret: clientSecret,
          scope: 'https://graph.microsoft.com/.default',
          grant_type: 'client_credentials',
        }).toString(),
      });
      if (!res.ok) return null;
      const data = await res.json();
      return data.access_token || null;
    } catch {
      return null;
    }
  }
}

// ============================================================================
// EXCEL POLLING WORKER
// ============================================================================

export class ExcelPollingWorker extends BasePollingWorker {
  get queueName(): string {
    return POLLING_QUEUE_NAMES.EXCEL_POLLING;
  }

  get serviceType(): string {
    return 'excel';
  }

  createAdapter(): BaseDatabaseAdapter {
    return new ExcelAdapter();
  }
}

export function createExcelPollingWorker(): ExcelPollingWorker {
  return new ExcelPollingWorker();
}

export default createExcelPollingWorker;