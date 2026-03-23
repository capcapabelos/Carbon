// lib/triggers/adapters/facebook.adapter.ts
import type { TriggerAdapter } from '../types';

export const facebookTriggerAdapter: TriggerAdapter = {
  name: 'Facebook',
  mode: 'webhook',
  serviceType: 'facebook',

  // Facebook uses App Dashboard configuration — the webhook URL is configured
  // in the Meta App Dashboard, not via API. So "registration" here stores
  // the mapping and tells the user to configure their Facebook App.
  async registerWebhook({ webhookUrl, credentials, nodeParams }) {
    return {
      success: true,
      externalWebhookId: `facebook_${Date.now()}`,
      registeredUrl: webhookUrl,
      meta: {
        note: 'Configure your Facebook App Webhooks in the Meta App Dashboard to point to: ' + webhookUrl,
        events: nodeParams.events || ['feed'],
      },
    };
  },

  async unregisterWebhook() {
    // No API call needed — user manages their Facebook App config in the Meta Dashboard
    return { success: true };
  },
};
