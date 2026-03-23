// lib/triggers/adapters/linear.adapter.ts
import type { TriggerAdapter } from '../types';

export const linearTriggerAdapter: TriggerAdapter = {
  name: 'Linear',
  mode: 'webhook',
  serviceType: 'linear',

  async registerWebhook({ webhookUrl, credentials, nodeParams }) {
    const apiKey = credentials.apiKey || credentials.accessToken || '';
    const resourceTypes = nodeParams.resourceTypes || ['Issue'];

    if (!apiKey) return { success: false, error: 'Linear API key is required' };

    const res = await fetch('https://api.linear.app/graphql', {
      method: 'POST',
      headers: {
        'Authorization': apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        query: `mutation {
          webhookCreate(input: {
            url: "${webhookUrl}",
            resourceTypes: [${resourceTypes.map((r: string) => `"${r}"`).join(', ')}],
            enabled: true
          }) {
            success
            webhook { id }
          }
        }`,
      }),
    });

    const data = await res.json();
    const webhook = data?.data?.webhookCreate;

    if (!webhook?.success) {
      return { success: false, error: 'Failed to create Linear webhook' };
    }

    return {
      success: true,
      externalWebhookId: webhook.webhook.id,
      registeredUrl: webhookUrl,
    };
  },

  async unregisterWebhook({ externalWebhookId, credentials }) {
    const apiKey = credentials.apiKey || credentials.accessToken || '';
    if (!apiKey) return { success: true };

    await fetch('https://api.linear.app/graphql', {
      method: 'POST',
      headers: {
        'Authorization': apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        query: `mutation { webhookDelete(id: "${externalWebhookId}") { success } }`,
      }),
    });

    return { success: true };
  },
};
