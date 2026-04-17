// lib/nodes/credentials/whatsapp/WhatsAppTriggerApi.credentials.ts

import type { ICredentialType, INodeProperties, ICredentialTestRequest } from '../types';

export class WhatsAppTriggerApi implements ICredentialType {
  name = 'whatsAppTriggerApi';
  displayName = 'WhatsApp OAuth API';
  documentationUrl = 'https://developers.facebook.com/docs/whatsapp/cloud-api/get-started';
  
  authValue = 'oAuth2';

  properties: INodeProperties[] = [
    {
      displayName: 'Client ID',
      name: 'clientId',
      type: 'string',
      default: '',
      required: true,
      description: 'Facebook App Client ID',
    },
    {
      displayName: 'Client Secret',
      name: 'clientSecret',
      type: 'string',
      typeOptions: { password: true },
      default: '',
      required: true,
      description: 'Facebook App Client Secret',
    },
  ];

  test: ICredentialTestRequest = {
    request: {
      method: 'POST',
      baseURL: 'https://graph.facebook.com/v19.0/oauth/access_token',
      body: {
        client_id: '={{$credentials.clientId}}',
        client_secret: '={{$credentials.clientSecret}}',
        grant_type: 'client_credentials',
      },
    },
  };
}

export const whatsAppTriggerApiCredentials = new WhatsAppTriggerApi();
