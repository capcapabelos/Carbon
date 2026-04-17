// lib/nodes/credentials/discord/DiscordOAuth2Api.credentials.ts
import type { ICredentialType, ICredentialTestRequest } from '../types';

const DEFAULT_SCOPES = ['identify', 'guilds', 'guilds.join', 'bot'];

export class DiscordOAuth2Api implements ICredentialType {
  name = 'discordOAuth2Api';
  displayName = 'Discord OAuth2 API';
  authValue = 'oAuth2';
  documentationUrl = 'https://discord.com/developers/applications';
  extends = ['oAuth2Api'];
  
  properties = [
    {
      displayName: 'Client ID',
      name: 'clientId',
      type: 'string' as const,
      default: '',
      required: true,
      description: 'OAuth2 Application Client ID',
    },
    {
      displayName: 'Client Secret',
      name: 'clientSecret',
      type: 'string' as const,
      default: '',
      required: true,
      typeOptions: { password: true },
      description: 'OAuth2 Application Client Secret',
    },
    {
      displayName: 'Bot Token',
      name: 'botToken',
      type: 'string' as const,
      default: '',
      typeOptions: { password: true },
      description: 'Optional bot token for bot-specific operations',
    },
    {
      displayName: 'Scope',
      name: 'scope',
      type: 'hidden' as const,
      default: DEFAULT_SCOPES.join(' '),
    },
  ];

  test: ICredentialTestRequest = {
    request: {
      url: 'https://discord.com/api/v10/users/@me',
      method: 'GET',
    },
  };
}

// Singleton instance
export const discordOAuth2ApiCredentials = new DiscordOAuth2Api();
