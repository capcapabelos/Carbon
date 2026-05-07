// lib/nodes/credentials/mondayCom/MondayComApi.credentials.ts
// Credenciales API Token para Monday.com
// Adaptado desde n8n-nodes-base

import type { ICredentialType, ICredentialTestRequest } from '../types';

export class MondayComApi implements ICredentialType {
  name = 'mondayComApi';
  displayName = 'Monday.com API';
  authValue = 'apiToken';
  documentationUrl = 'https://developer.monday.com/api-reference/docs';

  properties = [
    {
      displayName: 'Token V2',
      name: 'apiToken',
      type: 'string' as const,
      default: '',
      required: true,
      typeOptions: { password: true },
      description: 'Your Monday.com API v2 token (found in Admin → API)',
    },
  ];

  test: ICredentialTestRequest = {
    request: {
      url: 'https://api.monday.com/v2',
      method: 'POST',
      body: '{"query":"{ me { name } }"}',
      headers: { 'Content-Type': 'application/json' },
    },
  };
}

export const mondayComApiCredentials = new MondayComApi();
