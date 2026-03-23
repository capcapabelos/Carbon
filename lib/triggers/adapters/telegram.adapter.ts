// lib/triggers/adapters/telegram.adapter.ts
import type { TriggerAdapter } from '../types';

export const telegramTriggerAdapter: TriggerAdapter = {
  name: 'Telegram',
  mode: 'webhook',
  serviceType: 'telegram',

  async registerWebhook({ webhookUrl, credentials }) {
    const token = credentials.accessToken || credentials.botToken || '';
    if (!token) return { success: false, error: 'Bot token is required' };

    const res = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: webhookUrl }),
    });

    const data = await res.json();
    if (!data.ok) {
      return { success: false, error: data.description || 'Failed to set webhook' };
    }

    return {
      success: true,
      externalWebhookId: `telegram_${token.split(':')[0]}`,
      registeredUrl: webhookUrl,
    };
  },

  async unregisterWebhook({ credentials }) {
    const token = credentials.accessToken || credentials.botToken || '';
    if (!token) return { success: true };

    await fetch(`https://api.telegram.org/bot${token}/deleteWebhook`, {
      method: 'POST',
    });

    return { success: true };
  },
};
