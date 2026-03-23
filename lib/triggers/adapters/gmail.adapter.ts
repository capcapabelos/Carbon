// lib/triggers/adapters/gmail.adapter.ts
import type { TriggerAdapter } from '../types';

export const gmailTriggerAdapter: TriggerAdapter = {
  name: 'Gmail',
  mode: 'polling',
  serviceType: 'gmail',
  pollingInterval: 120_000, // 2 minutes

  async poll({ credentials, nodeParams, lastPollState }) {
    const token = credentials.accessToken || '';
    if (!token) return { items: [], pollState: lastPollState };

    // Build query — new messages since last check
    const lastTimestamp = lastPollState?.lastTimestamp || 0;
    const afterQuery = lastTimestamp ? ` after:${Math.floor(lastTimestamp / 1000)}` : '';
    const labelFilter = nodeParams.labels || 'INBOX';
    const q = `${nodeParams.query || ''}${afterQuery}`.trim();

    const params = new URLSearchParams({
      q: q || `label:${labelFilter}`,
      maxResults: String(nodeParams.maxResults || 10),
    });

    const res = await fetch(
      `https://gmail.googleapis.com/gmail/v1/users/me/messages?${params}`,
      { headers: { Authorization: `Bearer ${token}` } }
    );

    if (!res.ok) return { items: [], pollState: lastPollState };

    const data = await res.json();
    const messages = data.messages || [];

    if (messages.length === 0) {
      return { items: [], pollState: { lastTimestamp: Date.now() } };
    }

    // Fetch message details (batch first 10)
    const items = await Promise.all(
      messages.slice(0, 10).map(async (msg: any) => {
        const detail = await fetch(
          `https://gmail.googleapis.com/gmail/v1/users/me/messages/${msg.id}?format=metadata`,
          { headers: { Authorization: `Bearer ${token}` } }
        );
        return detail.ok ? detail.json() : { id: msg.id };
      })
    );

    return {
      items,
      pollState: { lastTimestamp: Date.now(), lastMessageId: messages[0]?.id },
    };
  },
};
