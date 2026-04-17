// lib/nodes/credentials/linear/LinearApi.credentials.ts

import type { ICredentialType, INodeProperties } from '../types';

export class LinearApi implements ICredentialType {
  name = 'linearApi';
  displayName = 'Linear API';
  documentationUrl = 'https://developers.linear.app/docs/graphql/working-with-the-graphql-api';
  
  // Para el sistema de tabs
  authValue = 'apiToken';

  properties: INodeProperties[] = [
    {
      displayName: 'API Key',
      name: 'apiKey',
      type: 'string',
      typeOptions: { password: true },
      default: '',
      required: true,
      description: 'The API key for Linear. You can create one in Settings > API',
    },
  ];

  authenticate = {
    type: 'generic' as const,
    properties: {
      headers: {
        Authorization: '={{$credentials.apiKey}}',
      },
    },
  };
}

export const linearApiCredentials = new LinearApi();
