// lib/triggers/adapters/figma.adapter.ts
import type { TriggerAdapter } from '../types';

export const figmaTriggerAdapter: TriggerAdapter = {
  name: 'Figma',
  mode: 'webhook',
  serviceType: 'figma',

  async registerWebhook({ webhookUrl, credentials, nodeParams }) {
    const token = credentials.accessToken || '';
    const teamId = nodeParams.teamId || '';
    const eventType = nodeParams.eventType || 'FILE_UPDATE';

    if (!teamId) {
      return { success: false, error: 'teamId is required to register a Figma webhook' };
    }

    // Generate a random passcode for webhook verification
    const passcode = Array.from(crypto.getRandomValues(new Uint8Array(24)))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');

    const res = await fetch('https://api.figma.com/v2/webhooks', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        event_type: eventType,
        team_id: teamId,
        endpoint: webhookUrl,
        passcode,
        description: 'StorelyAI trigger',
      }),
    });

    if (!res.ok) {
      const err = await res.text();
      return { success: false, error: `Figma API error ${res.status}: ${err}` };
    }

    const hook = await res.json();
    return {
      success: true,
      externalWebhookId: String(hook.id),
      registeredUrl: webhookUrl,
      meta: { passcode, teamId },
    };
  },

  async unregisterWebhook({ externalWebhookId, credentials }) {
    const token = credentials.accessToken || '';

    const res = await fetch(`https://api.figma.com/v2/webhooks/${externalWebhookId}`, {
      method: 'DELETE',
      headers: {
        'Authorization': `Bearer ${token}`,
      },
    });

    return { success: res.ok || res.status === 404 };
  },
};
