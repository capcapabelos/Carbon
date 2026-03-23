// lib/triggers/adapters/whatsapp.adapter.ts
import type { TriggerAdapter } from '../types';

export const whatsappTriggerAdapter: TriggerAdapter = {
  name: 'WhatsApp',
  mode: 'webhook',
  serviceType: 'whatsapp',

  // WhatsApp uses Meta App Dashboard configuration — the webhook URL is configured
  // in the Meta App Dashboard under WhatsApp > Configuration, not via API.
  // So "registration" here stores the mapping and tells the user to configure it.
  async registerWebhook({ webhookUrl, credentials, nodeParams }) {
    return {
      success: true,
      externalWebhookId: `whatsapp_${Date.now()}`,
      registeredUrl: webhookUrl,
      meta: {
        note: 'Configure your WhatsApp webhook URL in the Meta App Dashboard (WhatsApp > Configuration) to: ' + webhookUrl,
        events: nodeParams.events || ['messages'],
      },
    };
  },

  async unregisterWebhook() {
    // No API call needed — user manages their WhatsApp webhook config in the Meta Dashboard
    return { success: true };
  },
};
