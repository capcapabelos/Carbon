// lib/nodes/credentials/mailchimp/MailchimpApi.credentials.ts

import type { ICredentialType, INodeProperties, ICredentialTestRequest } from '../types';

export class MailchimpApi implements ICredentialType {
  name = 'mailchimpApi';
  displayName = 'Mailchimp API';
  documentationUrl = 'https://mailchimp.com/developer/marketing/guides/quick-start/';
  
  // Para el sistema de tabs
  authValue = 'apiKey';

  properties: INodeProperties[] = [
    {
      displayName: 'API Key',
      name: 'apiKey',
      type: 'string',
      typeOptions: { password: true },
      default: '',
      required: true,
      description: 'The API key for Mailchimp. You can find it in Account Settings > Extras > API Keys',
    },
  ];

  authenticate = {
    type: 'generic' as const,
    properties: {
      headers: {
        Authorization: '=apikey {{$credentials.apiKey}}',
      },
    },
  };

  test: ICredentialTestRequest = {
    request: {
      baseURL: '=https://{{$credentials.apiKey.split("-").pop()}}.api.mailchimp.com/3.0',
      url: '/lists',
    },
  };
}

export const mailchimpApiCredentials = new MailchimpApi();
