// lib/triggers/adapters/mailchimp.adapter.ts
import type { TriggerAdapter } from '../types';

export const mailchimpTriggerAdapter: TriggerAdapter = {
  name: 'Mailchimp',
  mode: 'webhook',
  serviceType: 'mailchimp',

  async registerWebhook({ webhookUrl, credentials, nodeParams }) {
    const apiKey = credentials.apiKey || '';
    const listId = nodeParams.listId || credentials.listId || '';

    if (!apiKey) return { success: false, error: 'Mailchimp API key is required' };
    if (!listId) return { success: false, error: 'Mailchimp list/audience ID is required' };

    // Extract data center from API key (format: key-dc3)
    const dc = apiKey.split('-').pop() || 'us1';

    const res = await fetch(`https://${dc}.api.mailchimp.com/3.0/lists/${listId}/webhooks`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        url: webhookUrl,
        events: {
          subscribe: true,
          unsubscribe: true,
          campaign: true,
        },
        sources: {
          user: true,
          admin: true,
          api: true,
        },
      }),
    });

    if (!res.ok) {
      const err = await res.text();
      return { success: false, error: `Mailchimp API error ${res.status}: ${err}` };
    }

    const data = await res.json();
    return {
      success: true,
      externalWebhookId: String(data.id),
      registeredUrl: webhookUrl,
      meta: { dc, listId },
    };
  },

  async unregisterWebhook({ externalWebhookId, credentials, meta }) {
    const apiKey = credentials.apiKey || '';
    const dc = meta?.dc || apiKey.split('-').pop() || 'us1';
    const listId = meta?.listId || credentials.listId || '';

    if (!listId) return { success: true };

    const res = await fetch(
      `https://${dc}.api.mailchimp.com/3.0/lists/${listId}/webhooks/${externalWebhookId}`,
      {
        method: 'DELETE',
        headers: { 'Authorization': `Bearer ${apiKey}` },
      }
    );

    return { success: res.ok || res.status === 404 };
  },
};
