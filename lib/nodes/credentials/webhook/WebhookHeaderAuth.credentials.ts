// lib/nodes/credentials/Webhook/WebhookHeaderAuth.credentials.ts
// HTTP Header Auth Credentials for Webhook

import type { ICredentialType, INodeProperties } from '@/lib/ai/tools/n8n/types';

export const httpHeaderAuthCredentialsProperties: INodeProperties[] = [
  {
    displayName: 'Name',
    name: 'name',
    type: 'string',
    default: '',
    required: true,
    description: 'The name of the header parameter',
  },
  {
    displayName: 'Value',
    name: 'value',
    type: 'string',
    typeOptions: {
      password: true,
    },
    default: '',
    required: true,
    description: 'The value of the header parameter',
  },
];

export class HttpHeaderAuth implements ICredentialType {
  name = 'httpHeaderAuth';
  displayName = 'HTTP Header Auth';
  documentationUrl = 'https://docs.n8n.io/integrations/builtin/credentials/httprequest/';
  
  authValue = 'headerAuth';
  
  properties: INodeProperties[] = httpHeaderAuthCredentialsProperties;
}

export const httpHeaderAuthCredentials = new HttpHeaderAuth();