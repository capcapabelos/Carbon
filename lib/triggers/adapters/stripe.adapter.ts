// lib/triggers/adapters/stripe.adapter.ts
import type { TriggerAdapter } from '../types';

export const stripeTriggerAdapter: TriggerAdapter = {
  name: 'Stripe',
  mode: 'webhook',
  serviceType: 'stripe',

  async registerWebhook({ webhookUrl, credentials, nodeParams }) {
    const apiKey = credentials.apiKey || credentials.secretKey || '';
    const events = nodeParams.events || ['checkout.session.completed'];

    if (!apiKey) return { success: false, error: 'Stripe API key is required' };

    const body = new URLSearchParams();
    body.append('url', webhookUrl);
    (Array.isArray(events) ? events : [events]).forEach((e: string) => {
      body.append('enabled_events[]', e);
    });

    const res = await fetch('https://api.stripe.com/v1/webhook_endpoints', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: body.toString(),
    });

    if (!res.ok) {
      const err = await res.text();
      return { success: false, error: `Stripe API error ${res.status}: ${err}` };
    }

    const data = await res.json();
    return {
      success: true,
      externalWebhookId: data.id,
      registeredUrl: webhookUrl,
      meta: { secret: data.secret },
    };
  },

  async unregisterWebhook({ externalWebhookId, credentials }) {
    const apiKey = credentials.apiKey || credentials.secretKey || '';
    if (!apiKey) return { success: true };

    const res = await fetch(`https://api.stripe.com/v1/webhook_endpoints/${externalWebhookId}`, {
      method: 'DELETE',
      headers: { 'Authorization': `Bearer ${apiKey}` },
    });

    return { success: res.ok || res.status === 404 };
  },
};
