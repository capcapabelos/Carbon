// lib/triggers/adapters/hubspot.adapter.ts
import type { TriggerAdapter } from '../types';

export const hubspotTriggerAdapter: TriggerAdapter = {
  name: 'HubSpot',
  mode: 'webhook',
  serviceType: 'hubspot',

  async registerWebhook({ webhookUrl, credentials, nodeParams }) {
    const token = credentials.apiKey || credentials.appToken || '';
    const appId = nodeParams.appId || credentials.appId || '';

    if (!appId) return { success: false, error: 'HubSpot appId is required' };
    if (!token) return { success: false, error: 'HubSpot API key or app token is required' };

    const res = await fetch(`https://api.hubapi.com/webhooks/v3/${appId}/subscriptions`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        eventType: nodeParams.eventType,
        active: true,
        propertyName: nodeParams.propertyName,
      }),
    });

    if (!res.ok) {
      const err = await res.text();
      return { success: false, error: `HubSpot API error ${res.status}: ${err}` };
    }

    const data = await res.json();
    return {
      success: true,
      externalWebhookId: String(data.id),
      registeredUrl: webhookUrl,
      meta: { appId },
    };
  },

  async unregisterWebhook({ externalWebhookId, credentials, meta }) {
    const token = credentials.apiKey || credentials.appToken || '';
    const appId = meta?.appId || credentials.appId || '';

    if (!appId) return { success: true };

    const res = await fetch(
      `https://api.hubapi.com/webhooks/v3/${appId}/subscriptions/${externalWebhookId}`,
      {
        method: 'DELETE',
        headers: { 'Authorization': `Bearer ${token}` },
      }
    );

    return { success: res.ok || res.status === 404 };
  },
};
