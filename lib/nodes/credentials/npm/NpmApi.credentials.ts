// lib/nodes/credentials/npm/NpmApi.credentials.ts
// NPM API Credentials

import type { ICredentialType, INodeProperties } from '@/lib/ai/tools/n8n/types';

export const npmApiCredentialsProperties: INodeProperties[] = [
  {
    displayName: 'Access Token',
    name: 'accessToken',
    type: 'string',
    typeOptions: { password: true },
    default: '',
    description: 'NPM access token for authentication',
  },
  {
    displayName: 'Registry URL',
    name: 'registryUrl',
    type: 'string',
    default: 'https://registry.npmjs.org',
    description: 'The NPM registry URL to use',
  },
];

export class NpmApi implements ICredentialType {
  name = 'npmApi';
  displayName = 'NPM API';
  documentationUrl = 'https://docs.n8n.io/integrations/builtin/credentials/npm/';
  
  // Auth value for credential tabs
  authValue = 'npmApi';
  
  properties: INodeProperties[] = npmApiCredentialsProperties;
  
  authenticate = {
    type: 'generic' as const,
    properties: {
      headers: {
        Authorization: '=Bearer {{$credentials.accessToken}}',
      },
    },
  };
  
  test = {
    request: {
      baseURL: '={{$credentials.registryUrl}}',
      url: '/-/whoami',
    },
  };
}

export const npmApiCredentials = new NpmApi();