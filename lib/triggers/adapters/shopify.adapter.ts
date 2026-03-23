// lib/triggers/adapters/shopify.adapter.ts
import type { TriggerAdapter } from '../types';

export const shopifyTriggerAdapter: TriggerAdapter = {
  name: 'Shopify',
  mode: 'webhook',
  serviceType: 'shopify',

  async registerWebhook({ webhookUrl, credentials, nodeParams }) {
    const shop = credentials.shopSubdomain || credentials.shop || '';
    const token = credentials.accessToken || credentials.password || '';
    const topic = nodeParams.topic || 'orders/create';

    if (!shop) return { success: false, error: 'Shop subdomain is required' };

    const res = await fetch(`https://${shop}.myshopify.com/admin/api/2024-01/webhooks.json`, {
      method: 'POST',
      headers: {
        'X-Shopify-Access-Token': token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        webhook: {
          topic,
          address: webhookUrl,
          format: 'json',
        },
      }),
    });

    if (!res.ok) {
      const err = await res.text();
      return { success: false, error: `Shopify API error ${res.status}: ${err}` };
    }

    const data = await res.json();
    return {
      success: true,
      externalWebhookId: String(data.webhook?.id),
      registeredUrl: webhookUrl,
      meta: { shop, topic },
    };
  },

  async unregisterWebhook({ externalWebhookId, credentials }) {
    const shop = credentials.shopSubdomain || credentials.shop || '';
    const token = credentials.accessToken || credentials.password || '';

    if (!shop) return { success: true };

    const res = await fetch(
      `https://${shop}.myshopify.com/admin/api/2024-01/webhooks/${externalWebhookId}.json`,
      {
        method: 'DELETE',
        headers: { 'X-Shopify-Access-Token': token },
      }
    );

    return { success: res.ok || res.status === 404 };
  },
};
