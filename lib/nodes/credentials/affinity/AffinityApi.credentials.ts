// lib/nodes/credentials/affinity/AffinityApi.credentials.ts
import type { ICredentialType, ICredentialTestRequest } from '../types';

export class AffinityApi implements ICredentialType {
  name = 'affinityApi';
  displayName = 'Affinity API';
  authValue = 'apiKey';
  documentationUrl = 'https://api-docs.affinity.co/';

  properties = [
    {
      displayName: 'API Key',
      name: 'apiKey',
      type: 'string' as const,
      default: '',
      required: true,
      typeOptions: { password: true },
      description: 'Your Affinity API key (uses Basic Auth with empty username)',
    },
  ];

  test: ICredentialTestRequest = {
    request: {
      url: 'https://api.affinity.co/lists',
      method: 'GET',
    },
  };
}

export const affinityApiCredentials = new AffinityApi();
