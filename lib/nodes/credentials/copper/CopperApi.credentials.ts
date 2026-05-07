// lib/nodes/credentials/copper/CopperApi.credentials.ts
import type { ICredentialType, ICredentialTestRequest } from '../types';

export class CopperApi implements ICredentialType {
  name = 'copperApi';
  displayName = 'Copper API';
  authValue = 'apiKey';
  documentationUrl = 'https://developer.copper.com/';

  properties = [
    {
      displayName: 'API Key',
      name: 'apiKey',
      type: 'string' as const,
      default: '',
      required: true,
      typeOptions: { password: true },
      description: 'Your Copper API key (found in Settings → Integrations → API Keys)',
    },
    {
      displayName: 'Email',
      name: 'email',
      type: 'string' as const,
      default: '',
      required: true,
      placeholder: 'name@email.com',
      description: 'The email address associated with your Copper account',
    },
  ];

  test: ICredentialTestRequest = {
    request: {
      url: 'https://api.copper.com/developer_api/v1/account',
      method: 'GET',
    },
  };
}

export const copperApiCredentials = new CopperApi();
