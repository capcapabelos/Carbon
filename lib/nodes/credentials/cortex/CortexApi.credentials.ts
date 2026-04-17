// lib/nodes/credentials/cortex/CortexApi.credentials.ts

import type { ICredentialType, INodeProperties, ICredentialTestRequest } from '../types';

export class CortexApi implements ICredentialType {
  name = 'cortexApi';
  displayName = 'Cortex API';
  documentationUrl = 'https://github.com/TheHive-Project/CortexDocs/blob/master/api/api-guide.md';

  // Para el sistema de tabs
  authValue = 'apiKey';

  properties: INodeProperties[] = [
    {
      displayName: 'API Key',
      name: 'cortexApiKey',
      type: 'string',
      typeOptions: { password: true },
      default: '',
      required: true,
      description: 'The API key for authenticating with the Cortex instance',
    },
    {
      displayName: 'Cortex Instance',
      name: 'host',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'https://localhost:9001',
      description: 'The URL of the Cortex instance',
    },
  ];

  test: ICredentialTestRequest = {
    request: {
      baseURL: '={{$credentials.host}}',
      url: '/api/analyzer',
      headers: {
        Authorization: '=Bearer {{$credentials.cortexApiKey}}',
      },
    },
  };
}

export const cortexApiCredentials = new CortexApi();
