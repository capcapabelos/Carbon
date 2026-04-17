// lib/nodes/credentials/discord/DiscordBotApi.credentials.ts
import type { ICredentialType, ICredentialTestRequest, IAuthenticateGeneric } from '../types';

export class DiscordBotApi implements ICredentialType {
  name = 'discordBotApi';
  displayName = 'Discord Bot API';
  authValue = 'botToken';
  documentationUrl = 'https://discord.com/developers/applications';
  
  properties = [
    {
      displayName: 'Bot Token',
      name: 'botToken',
      type: 'string' as const,
      default: '',
      required: true,
      typeOptions: { password: true },
      description: 'The bot token from the Discord Developer Portal',
      hint: 'Go to discord.com/developers → Your App → Bot → Token',
    },
  ];

  authenticate: IAuthenticateGeneric = {
    type: 'generic',
    properties: {
      headers: {
        Authorization: 'Bot {{botToken}}',
      },
    },
  };

  test: ICredentialTestRequest = {
    request: {
      url: 'https://discord.com/api/v10/users/@me/guilds',
      method: 'GET',
    },
  };
}

// Singleton instance
export const discordBotApiCredentials = new DiscordBotApi();
