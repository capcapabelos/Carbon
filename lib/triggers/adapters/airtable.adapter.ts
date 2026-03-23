// lib/triggers/adapters/airtable.adapter.ts
import type { TriggerAdapter } from '../types';

export const airtableTriggerAdapter: TriggerAdapter = {
  name: 'Airtable',
  mode: 'polling',
  serviceType: 'airtable',
  pollingInterval: 120_000, // 2 minutes

  async poll({ credentials, nodeParams, lastPollState }) {
    const token = credentials.accessToken || credentials.apiKey || '';
    if (!token) return { items: [], pollState: lastPollState };

    const baseId = nodeParams.baseId || '';
    const tableId = nodeParams.tableId || nodeParams.table || '';

    if (!baseId || !tableId) return { items: [], pollState: lastPollState };

    // Fetch records sorted by creation time descending
    const params = new URLSearchParams({
      maxRecords: String(nodeParams.maxRecords || 20),
      sort: JSON.stringify([{ field: 'Created', direction: 'desc' }]),
    });

    // If we have a last poll time, filter for records created after it
    const lastTime = lastPollState?.lastCreatedTime;
    if (lastTime) {
      params.set('filterByFormula', `IS_AFTER(CREATED_TIME(), '${lastTime}')`);
    }

    const res = await fetch(
      `https://api.airtable.com/v0/${baseId}/${encodeURIComponent(tableId)}?${params}`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
      }
    );

    if (!res.ok) return { items: [], pollState: lastPollState };

    const data = await res.json();
    const records = data.records || [];

    if (records.length === 0) {
      return { items: [], pollState: { lastCreatedTime: new Date().toISOString() } };
    }

    const items = records.map((r: any) => ({
      id: r.id,
      createdTime: r.createdTime,
      ...r.fields,
    }));

    return {
      items,
      pollState: { lastCreatedTime: new Date().toISOString() },
    };
  },
};
