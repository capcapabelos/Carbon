// lib/nodes/credentials/notion/NotionApi.credentials.ts
// Credenciales API para Notion (Internal Integration)

import type { ICredentialType, ICredentialTestRequest, IAuthenticateGeneric } from '../types';

export class NotionApi implements ICredentialType {
  name = 'notionApi';
  displayName = 'Notion API';
  authValue = 'apiKey';
  documentationUrl = 'https://developers.notion.com/docs/getting-started';
  
  properties = [
    {
      displayName: 'Internal Integration Secret',
      name: 'apiKey',
      type: 'string' as const,
      default: '',
      required: true,
      typeOptions: { password: true },
      description: 'The Internal Integration Secret from your Notion integration',
      hint: 'Create an integration at notion.so/my-integrations',
    },
  ];

  authenticate: IAuthenticateGeneric = {
    type: 'generic',
    properties: {
      headers: {
        Authorization: 'Bearer {{apiKey}}',
        'Notion-Version': '2022-02-22',
      },
    },
  };

  test: ICredentialTestRequest = {
    request: {
      baseURL: 'https://api.notion.com/v1',
      url: '/users/me',
      method: 'GET',
    },
  };
}

// Singleton instance
export const notionApiCredentials = new NotionApi();