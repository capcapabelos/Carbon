// lib/triggers/adapters/notion.adapter.ts
import type { TriggerAdapter } from '../types';

export const notionTriggerAdapter: TriggerAdapter = {
  name: 'Notion',
  mode: 'polling',
  serviceType: 'notion',
  pollingInterval: 180_000, // 3 minutes

  async poll({ credentials, nodeParams, lastPollState }) {
    const token = credentials.apiKey || credentials.accessToken || '';
    if (!token) return { items: [], pollState: lastPollState };

    const databaseId = nodeParams.databaseId || '';
    if (!databaseId) return { items: [], pollState: lastPollState };

    // Query for pages updated after last poll
    const lastTime = lastPollState?.lastEditedTime || new Date(Date.now() - 300_000).toISOString();

    const res = await fetch(`https://api.notion.com/v1/databases/${databaseId}/query`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json',
        'Notion-Version': '2022-06-28',
      },
      body: JSON.stringify({
        filter: {
          timestamp: 'last_edited_time',
          last_edited_time: { after: lastTime },
        },
        sorts: [{ timestamp: 'last_edited_time', direction: 'descending' }],
        page_size: nodeParams.maxResults || 20,
      }),
    });

    if (!res.ok) return { items: [], pollState: lastPollState };

    const data = await res.json();
    const pages = data.results || [];

    if (pages.length === 0) {
      return { items: [], pollState: { lastEditedTime: new Date().toISOString() } };
    }

    const items = pages.map((page: any) => ({
      id: page.id,
      url: page.url,
      lastEditedTime: page.last_edited_time,
      properties: page.properties,
    }));

    return {
      items,
      pollState: { lastEditedTime: new Date().toISOString() },
    };
  },
};
