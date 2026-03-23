// lib/triggers/adapters/teams.adapter.ts
import type { TriggerAdapter } from '../types';

export const teamsTriggerAdapter: TriggerAdapter = {
  name: 'Microsoft Teams',
  mode: 'webhook',
  serviceType: 'microsoftteams',

  async registerWebhook({ webhookUrl, credentials, nodeParams }) {
    // Microsoft Teams uses Bot Framework / App configuration for incoming events.
    // Webhook registration is handled through the Azure Bot Service portal or
    // Teams App manifest — it cannot be done via a simple REST call like other services.
    //
    // The workflow webhook URL must be configured as the Bot messaging endpoint
    // in the Azure Bot Service settings, or used as the notification URL in
    // a Teams connector (Office 365 Connector / Incoming Webhook).
    //
    // We store the mapping so the trigger framework knows about it.

    return {
      success: true,
      externalWebhookId: `teams-mapping-${Date.now()}`,
      registeredUrl: webhookUrl,
      meta: {
        note:
          'Microsoft Teams webhooks require manual configuration in the Azure Bot Service ' +
          'portal or Teams App manifest. Set the messaging endpoint to: ' +
          webhookUrl,
        teamId: nodeParams.teamId,
        channelId: nodeParams.channelId,
      },
    };
  },

  async unregisterWebhook() {
    // No-op: Teams webhook removal is handled through the Azure portal / Teams admin.
    return { success: true };
  },
};
