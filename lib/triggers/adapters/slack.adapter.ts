// lib/triggers/adapters/slack.adapter.ts
import type { TriggerAdapter } from '../types';

export const slackTriggerAdapter: TriggerAdapter = {
  name: 'Slack',
  mode: 'webhook',
  serviceType: 'slack',

  // Slack uses Event Subscriptions — the URL is configured in the Slack App dashboard,
  // not via API. So "registration" here stores the mapping and tells the user to
  // configure their Slack App to point to our URL.
  async registerWebhook({ webhookUrl, credentials, nodeParams }) {
    // Slack doesn't have a "create webhook" API endpoint.
    // Instead, the user configures their Slack App's Event Subscriptions URL.
    // We just store the mapping so incoming events route correctly.
    return {
      success: true,
      externalWebhookId: `slack_${Date.now()}`,
      registeredUrl: webhookUrl,
      meta: {
        note: 'Configure your Slack App Event Subscriptions URL to: ' + webhookUrl,
        events: nodeParams.events || ['message.channels'],
      },
    };
  },

  async unregisterWebhook() {
    // No API call needed — user manages their Slack App config
    return { success: true };
  },
};
