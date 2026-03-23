// lib/triggers/adapters/box.adapter.ts
import type { TriggerAdapter } from '../types';

export const boxTriggerAdapter: TriggerAdapter = {
  name: 'Box',
  mode: 'webhook',
  serviceType: 'box',

  async registerWebhook({ webhookUrl, credentials, nodeParams }) {
    const accessToken = credentials.accessToken || '';

    if (!accessToken) return { success: false, error: 'Box access token is required' };

    const res = await fetch('https://api.box.com/2.0/webhooks', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        target: {
          id: nodeParams.folderId || '0',
          type: 'folder',
        },
        address: webhookUrl,
        triggers: nodeParams.triggers || ['FILE.UPLOADED'],
      }),
    });

    if (!res.ok) {
      const err = await res.text();
      return { success: false, error: `Box API error ${res.status}: ${err}` };
    }

    const data = await res.json();
    return {
      success: true,
      externalWebhookId: String(data.id),
      registeredUrl: webhookUrl,
    };
  },

  async unregisterWebhook({ externalWebhookId, credentials }) {
    const accessToken = credentials.accessToken || '';

    if (!accessToken) return { success: true };

    const res = await fetch(`https://api.box.com/2.0/webhooks/${externalWebhookId}`, {
      method: 'DELETE',
      headers: { 'Authorization': `Bearer ${accessToken}` },
    });

    return { success: res.ok || res.status === 404 };
  },
};
