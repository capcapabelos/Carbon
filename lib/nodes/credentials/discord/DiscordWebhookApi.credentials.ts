// lib/nodes/credentials/discord/DiscordWebhookApi.credentials.ts
import type { ICredentialType, ICredentialTestRequest } from '../types';

export class DiscordWebhookApi implements ICredentialType {
  name = 'discordWebhookApi';
  displayName = 'Discord Webhook';
  authValue = 'webhook';
  documentationUrl = 'https://support.discord.com/hc/en-us/articles/228383668';
  
  properties = [
    {
      displayName: 'Webhook URL',
      name: 'webhookUri',
      type: 'string' as const,
      required: true,
      default: '',
      placeholder: 'https://discord.com/api/webhooks/ID/TOKEN',
      typeOptions: { password: true },
      description: 'The Discord webhook URL. Found in Channel Settings → Integrations → Webhooks',
      hint: 'Right-click channel → Edit Channel → Integrations → Create Webhook → Copy URL',
    },
  ];

  test: ICredentialTestRequest = {
    request: {
      url: '={{webhookUri}}',
      method: 'GET',
    },
  };
}

// Singleton instance
export const discordWebhookApiCredentials = new DiscordWebhookApi();
