// lib/triggers/adapters/github.adapter.ts
import type { TriggerAdapter } from '../types';

export const githubTriggerAdapter: TriggerAdapter = {
  name: 'GitHub',
  mode: 'webhook',
  serviceType: 'github',

  async registerWebhook({ webhookUrl, credentials, nodeParams }) {
    const server = credentials.server || 'https://api.github.com';
    const owner = nodeParams.owner || '';
    const repo = nodeParams.repository || '';
    const events = nodeParams.events || ['push'];
    const token = credentials.accessToken || credentials.token || '';

    if (!owner || !repo) {
      return { success: false, error: 'Owner and repository are required' };
    }

    const res = await fetch(`${server}/repos/${owner}/${repo}/hooks`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Accept': 'application/vnd.github.v3+json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: 'web',
        active: true,
        events: Array.isArray(events) ? events : [events],
        config: {
          url: webhookUrl,
          content_type: 'json',
          insecure_ssl: '0',
        },
      }),
    });

    if (!res.ok) {
      const err = await res.text();
      return { success: false, error: `GitHub API error ${res.status}: ${err}` };
    }

    const hook = await res.json();
    return {
      success: true,
      externalWebhookId: String(hook.id),
      registeredUrl: webhookUrl,
    };
  },

  async unregisterWebhook({ externalWebhookId, credentials, meta }) {
    const server = credentials.server || 'https://api.github.com';
    const owner = meta?.owner || '';
    const repo = meta?.repository || '';
    const token = credentials.accessToken || credentials.token || '';

    if (!owner || !repo) return { success: true }; // can't unregister without context

    const res = await fetch(`${server}/repos/${owner}/${repo}/hooks/${externalWebhookId}`, {
      method: 'DELETE',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Accept': 'application/vnd.github.v3+json',
      },
    });

    return { success: res.ok || res.status === 404 };
  },
};
