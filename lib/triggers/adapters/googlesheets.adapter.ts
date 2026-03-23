// lib/triggers/adapters/googlesheets.adapter.ts
import type { TriggerAdapter } from '../types';

export const googleSheetsTriggerAdapter: TriggerAdapter = {
  name: 'Google Sheets',
  mode: 'polling',
  serviceType: 'googlesheets',
  pollingInterval: 180_000, // 3 minutes

  async poll({ credentials, nodeParams, lastPollState }) {
    const token = credentials.accessToken || '';
    if (!token) return { items: [], pollState: lastPollState };

    const spreadsheetId = nodeParams.spreadsheetId || nodeParams.documentId || '';
    const sheetName = nodeParams.sheetName || 'Sheet1';

    if (!spreadsheetId) return { items: [], pollState: lastPollState };

    const range = `${sheetName}!A:Z`;
    const res = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${encodeURIComponent(range)}`,
      { headers: { Authorization: `Bearer ${token}` } }
    );

    if (!res.ok) return { items: [], pollState: lastPollState };

    const data = await res.json();
    const rows = data.values || [];

    if (rows.length === 0) return { items: [], pollState: { rowCount: 0 } };

    const prevRowCount = lastPollState?.rowCount || 0;
    const currentRowCount = rows.length;

    // If row count increased, new rows were added
    if (currentRowCount > prevRowCount && prevRowCount > 0) {
      const headers = rows[0] || [];
      const newRows = rows.slice(prevRowCount).map((row: string[]) => {
        const obj: Record<string, string> = {};
        headers.forEach((h: string, i: number) => {
          obj[h] = row[i] || '';
        });
        return obj;
      });

      return {
        items: newRows,
        pollState: { rowCount: currentRowCount },
      };
    }

    return { items: [], pollState: { rowCount: currentRowCount } };
  },
};
