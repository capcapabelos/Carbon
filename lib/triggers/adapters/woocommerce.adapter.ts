// lib/triggers/adapters/woocommerce.adapter.ts
import type { TriggerAdapter } from '../types';

export const woocommerceTriggerAdapter: TriggerAdapter = {
  name: 'WooCommerce',
  mode: 'webhook',
  serviceType: 'woocommerce',

  async registerWebhook({ webhookUrl, credentials, nodeParams }) {
    const storeUrl = credentials.url || '';
    const consumerKey = credentials.consumerKey || '';
    const consumerSecret = credentials.consumerSecret || '';

    if (!storeUrl) return { success: false, error: 'WooCommerce store URL is required' };
    if (!consumerKey || !consumerSecret) {
      return { success: false, error: 'WooCommerce consumer key and secret are required' };
    }

    let endpoint = `${storeUrl}/wp-json/wc/v3/webhooks`;
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };

    if (credentials.includeCredentialsInQuery) {
      endpoint += `?consumer_key=${encodeURIComponent(consumerKey)}&consumer_secret=${encodeURIComponent(consumerSecret)}`;
    } else {
      const basicAuth = Buffer.from(`${consumerKey}:${consumerSecret}`).toString('base64');
      headers['Authorization'] = `Basic ${basicAuth}`;
    }

    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'StorelyAI',
        topic: nodeParams.topic || 'order.created',
        delivery_url: webhookUrl,
        status: 'active',
      }),
    });

    if (!res.ok) {
      const err = await res.text();
      return { success: false, error: `WooCommerce API error ${res.status}: ${err}` };
    }

    const data = await res.json();
    return {
      success: true,
      externalWebhookId: String(data.id),
      registeredUrl: webhookUrl,
      meta: { storeUrl },
    };
  },

  async unregisterWebhook({ externalWebhookId, credentials, meta }) {
    const storeUrl = meta?.storeUrl || credentials.url || '';
    const consumerKey = credentials.consumerKey || '';
    const consumerSecret = credentials.consumerSecret || '';

    if (!storeUrl) return { success: true };

    let endpoint = `${storeUrl}/wp-json/wc/v3/webhooks/${externalWebhookId}`;
    const headers: Record<string, string> = {};

    if (credentials.includeCredentialsInQuery) {
      endpoint += `?consumer_key=${encodeURIComponent(consumerKey)}&consumer_secret=${encodeURIComponent(consumerSecret)}`;
    } else {
      const basicAuth = Buffer.from(`${consumerKey}:${consumerSecret}`).toString('base64');
      headers['Authorization'] = `Basic ${basicAuth}`;
    }

    const res = await fetch(endpoint, { method: 'DELETE', headers });

    return { success: res.ok || res.status === 404 };
  },
};
