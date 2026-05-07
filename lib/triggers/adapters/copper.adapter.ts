// lib/triggers/adapters/copper.adapter.ts
// ============================================================================
// Copper Trigger Adapter — webhook registration via REST API v1
// Docs: https://developer.copper.com/webhooks/create-a-webhook.html
// ============================================================================

import type { TriggerAdapter } from '../types';

export const copperTriggerAdapter: TriggerAdapter = {
  name: 'Copper',
  mode: 'webhook',
  serviceType: 'copper',

  async registerWebhook({ webhookUrl, credentials, nodeParams }) {
    const apiKey = credentials.apiKey || '';
    const email  = credentials.email || '';

    if (!apiKey) return { success: false, error: 'Copper API key is required' };
    if (!email)  return { success: false, error: 'Copper user email is required' };

    // Copper event types: new, update, delete
    // Copper entity types: lead, person, company, opportunity, project, task
    const event = nodeParams.event || 'new';
    const type  = nodeParams.type  || 'lead';

    const res = await fetch('https://api.copper.com/developer_api/v1/webhooks', {
      method: 'POST',
      headers: {
        'X-PW-AccessToken': apiKey,
        'X-PW-UserEmail': email,
        'X-PW-Application': 'developer_api',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        target: webhookUrl,
        type,
        event,
      }),
    });

    if (!res.ok) {
      const err = await res.text();
      return { success: false, error: `Copper API error ${res.status}: ${err}` };
    }

    const data = await res.json();
    return {
      success: true,
      externalWebhookId: String(data.id || ''),
      registeredUrl: webhookUrl,
      meta: { type, event },
    };
  },

  async unregisterWebhook({ externalWebhookId, credentials }) {
    const apiKey = credentials.apiKey || '';
    const email  = credentials.email || '';

    if (!externalWebhookId) return { success: true };

    const res = await fetch(
      `https://api.copper.com/developer_api/v1/webhooks/${externalWebhookId}`,
      {
        method: 'DELETE',
        headers: {
          'X-PW-AccessToken': apiKey,
          'X-PW-UserEmail': email,
          'X-PW-Application': 'developer_api',
        },
      },
    );

    return { success: res.ok || res.status === 404 };
  },
};
