// lib/nodes/credentials/telegram/TelegramApi.credentials.ts

import type { ICredentialType, INodeProperties, ICredentialTestRequest } from '../types';

export class TelegramApi implements ICredentialType {
  name = 'telegramApi';
  displayName = 'Telegram API';
  documentationUrl = 'https://core.telegram.org/bots#botfather';
  
  // Para el sistema de tabs
  authValue = 'accessToken';

  properties: INodeProperties[] = [
    {
      displayName: 'Access Token',
      name: 'accessToken',
      type: 'string',
      typeOptions: { password: true },
      default: '',
      required: true,
      description: 'Chat with the <a href="https://telegram.me/botfather">BotFather</a> to obtain the access token',
    },
    {
      displayName: 'Base URL',
      name: 'baseUrl',
      type: 'string',
      default: 'https://api.telegram.org',
      description: 'Base URL for Telegram Bot API',
    },
  ];

  test: ICredentialTestRequest = {
    request: {
      baseURL: '={{$credentials.baseUrl}}/bot{{$credentials.accessToken}}',
      url: '/getMe',
    },
  };
}

export const telegramApiCredentials = new TelegramApi();
