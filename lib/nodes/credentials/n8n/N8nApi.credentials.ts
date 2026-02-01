// lib/nodes/credentials/n8n/N8nApi.credentials.ts

import type { ICredentialType, INodeProperties, ICredentialTestRequest } from '../types';

export class N8nApi implements ICredentialType {
  name = 'n8nApi';
  displayName = 'n8n API';
  documentationUrl = 'https://docs.n8n.io/api/authentication/';
  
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
      description: 'The API key for the n8n instance',
    },
    {
      displayName: 'Base URL',
      name: 'baseUrl',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'https://<name>.app.n8n.cloud/api/v1',
      description: 'The API URL of the n8n instance',
    },
  ];

  test: ICredentialTestRequest = {
    request: {
      baseURL: '={{$credentials.baseUrl}}',
      url: '/workflows?limit=5',
    },
  };
}

export const n8nApiCredentials = new N8nApi();