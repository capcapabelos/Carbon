// lib/triggers/adapters/affinity.adapter.ts
// ============================================================================
// Affinity Trigger Adapter — webhook registration via REST API
// Docs: https://api-docs.affinity.co/#webhooks
// ============================================================================

import type { TriggerAdapter } from '../types';

export const affinityTriggerAdapter: TriggerAdapter = {
  name: 'Affinity',
  mode: 'webhook',
  serviceType: 'affinity',

  async registerWebhook({ webhookUrl, credentials, nodeParams }) {
    const apiKey = credentials.apiKey || '';

    if (!apiKey) return { success: false, error: 'Affinity API key is required' };

    // Affinity webhook subscriptions
    const subscriptions = nodeParams.subscriptions || [
      'person.created', 'organization.created', 'opportunity.created',
    ];

    const res = await fetch('https://api.affinity.co/webhook', {
      method: 'POST',
      headers: {
        'Authorization': `Basic ${Buffer.from(`:${apiKey}`).toString('base64')}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        webhook_url: webhookUrl,
        subscriptions,
      }),
    });

    if (!res.ok) {
      const err = await res.text();
      return { success: false, error: `Affinity API error ${res.status}: ${err}` };
    }

    const data = await res.json();
    return {
      success: true,
      externalWebhookId: String(data.id || ''),
      registeredUrl: webhookUrl,
    };
  },

  async unregisterWebhook({ externalWebhookId, credentials }) {
    const apiKey = credentials.apiKey || '';

    if (!externalWebhookId) return { success: true };

    const res = await fetch(`https://api.affinity.co/webhook/${externalWebhookId}`, {
      method: 'DELETE',
      headers: {
        'Authorization': `Basic ${Buffer.from(`:${apiKey}`).toString('base64')}`,
      },
    });

    return { success: res.ok || res.status === 404 };
  },
};
