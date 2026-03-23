// lib/triggers/adapters/outlook.adapter.ts
import type { TriggerAdapter } from '../types';

export const outlookTriggerAdapter: TriggerAdapter = {
  name: 'Outlook',
  mode: 'polling',
  serviceType: 'outlook',
  pollingInterval: 120_000, // 2 minutes

  async poll({ credentials, nodeParams, lastPollState }) {
    const token = credentials.accessToken || '';
    if (!token) return { items: [], pollState: lastPollState };

    // Use the last received time to filter only new messages
    const lastTime = lastPollState?.lastReceivedTime || new Date(Date.now() - 120_000).toISOString();
    const folder = nodeParams.folder || 'inbox';
    const top = nodeParams.maxResults || 20;

    const filter = encodeURIComponent(`receivedDateTime ge ${lastTime}`);
    const orderBy = encodeURIComponent('receivedDateTime desc');
    const url =
      `https://graph.microsoft.com/v1.0/me/mailFolders/${folder}/messages` +
      `?$filter=${filter}&$orderby=${orderBy}&$top=${top}`;

    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
    });

    if (!res.ok) {
      return { items: [], pollState: lastPollState };
    }

    const data = await res.json();
    const messages: any[] = data.value || [];

    // Determine the newest receivedDateTime to use as cursor next time
    const newestTime =
      messages.length > 0
        ? messages[0].receivedDateTime
        : lastTime;

    return {
      items: messages,
      pollState: {
        lastReceivedTime: newestTime,
        lastPollTime: Date.now(),
      },
    };
  },
};
