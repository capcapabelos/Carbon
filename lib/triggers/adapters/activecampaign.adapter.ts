// lib/triggers/adapters/activecampaign.adapter.ts
// ============================================================================
// ActiveCampaign Trigger Adapter — webhook registration via REST API v3
// Docs: https://developers.activecampaign.com/reference/create-a-webhook
// ============================================================================

import type { TriggerAdapter } from '../types';

export const activeCampaignTriggerAdapter: TriggerAdapter = {
  name: 'ActiveCampaign',
  mode: 'webhook',
  serviceType: 'activecampaign',

  async registerWebhook({ webhookUrl, credentials, nodeParams }) {
    const apiUrl = credentials.apiUrl || '';
    const apiKey = credentials.apiKey || '';

    if (!apiUrl) return { success: false, error: 'ActiveCampaign API URL is required' };
    if (!apiKey) return { success: false, error: 'ActiveCampaign API key is required' };

    // Map node event params → AC webhook events
    const events = nodeParams.events || ['subscribe'];
    const sources = nodeParams.sources || ['public'];

    const res = await fetch(`${apiUrl}/api/3/webhooks`, {
      method: 'POST',
      headers: {
        'Api-Token': apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        webhook: {
          name: `ChamaAI - ${nodeParams.workflowName || 'Workflow'}`,
          url: webhookUrl,
          events,
          sources,
        },
      }),
    });

    if (!res.ok) {
      const err = await res.text();
      return { success: false, error: `ActiveCampaign API error ${res.status}: ${err}` };
    }

    const data = await res.json();
    return {
      success: true,
      externalWebhookId: String(data.webhook?.id || ''),
      registeredUrl: webhookUrl,
      meta: { apiUrl },
    };
  },

  async unregisterWebhook({ externalWebhookId, credentials, meta }) {
    const apiUrl = meta?.apiUrl || credentials.apiUrl || '';
    const apiKey = credentials.apiKey || '';

    if (!apiUrl || !externalWebhookId) return { success: true };

    const res = await fetch(`${apiUrl}/api/3/webhooks/${externalWebhookId}`, {
      method: 'DELETE',
      headers: { 'Api-Token': apiKey },
    });

    return { success: res.ok || res.status === 404 };
  },
};
