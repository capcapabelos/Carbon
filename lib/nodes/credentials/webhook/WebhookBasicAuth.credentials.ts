// lib/nodes/credentials/Webhook/WebhookBasicAuth.credentials.ts
// HTTP Basic Auth Credentials for Webhook

import type { ICredentialType, INodeProperties } from '@/lib/ai/tools/n8n/types';

export const httpBasicAuthCredentialsProperties: INodeProperties[] = [
  {
    displayName: 'User',
    name: 'user',
    type: 'string',
    default: '',
    required: true,
    description: 'The username for basic authentication',
  },
  {
    displayName: 'Password',
    name: 'password',
    type: 'string',
    typeOptions: {
      password: true,
    },
    default: '',
    required: true,
    description: 'The password for basic authentication',
  },
];

export class HttpBasicAuth implements ICredentialType {
  name = 'httpBasicAuth';
  displayName = 'HTTP Basic Auth';
  documentationUrl = 'https://docs.n8n.io/integrations/builtin/credentials/httprequest/';
  
  authValue = 'basicAuth';
  
  properties: INodeProperties[] = httpBasicAuthCredentialsProperties;
}

export const httpBasicAuthCredentials = new HttpBasicAuth();