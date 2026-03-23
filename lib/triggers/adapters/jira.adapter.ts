// lib/triggers/adapters/jira.adapter.ts
import type { TriggerAdapter } from '../types';

export const jiraTriggerAdapter: TriggerAdapter = {
  name: 'Jira',
  mode: 'webhook',
  serviceType: 'jira',

  async registerWebhook({ webhookUrl, credentials, nodeParams }) {
    const host = credentials.host || 'https://your-domain.atlassian.net';
    const email = credentials.email || '';
    const apiToken = credentials.apiToken || '';

    if (!email || !apiToken) {
      return { success: false, error: 'Jira email and apiToken are required' };
    }

    const basicAuth = Buffer.from(`${email}:${apiToken}`).toString('base64');

    const res = await fetch(`${host}/rest/webhooks/1.0/webhook`, {
      method: 'POST',
      headers: {
        'Authorization': `Basic ${basicAuth}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: 'StorelyAI',
        url: webhookUrl,
        events: nodeParams.events || ['jira:issue_created'],
        excludeBody: false,
      }),
    });

    if (!res.ok) {
      const err = await res.text();
      return { success: false, error: `Jira API error ${res.status}: ${err}` };
    }

    const data = await res.json();
    return {
      success: true,
      externalWebhookId: String(data.self || data.id),
      registeredUrl: webhookUrl,
      meta: { host },
    };
  },

  async unregisterWebhook({ externalWebhookId, credentials, meta }) {
    const host = meta?.host || credentials.host || 'https://your-domain.atlassian.net';
    const email = credentials.email || '';
    const apiToken = credentials.apiToken || '';

    if (!email || !apiToken) return { success: true };

    const basicAuth = Buffer.from(`${email}:${apiToken}`).toString('base64');

    const res = await fetch(`${host}/rest/webhooks/1.0/webhook/${externalWebhookId}`, {
      method: 'DELETE',
      headers: { 'Authorization': `Basic ${basicAuth}` },
    });

    return { success: res.ok || res.status === 404 };
  },
};
