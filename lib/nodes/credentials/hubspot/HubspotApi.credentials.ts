// lib/nodes/credentials/hubspot/HubspotApi.credentials.ts
// Credenciales API Key para HubSpot (legacy)
// Nota: HubSpot deprecó API keys en Nov 2022, preferir App Token u OAuth2
// Adaptado desde n8n-nodes-base

import type { ICredentialType, ICredentialTestRequest } from '../types';

export class HubspotApi implements ICredentialType {
  name = 'hubspotApi';
  displayName = 'HubSpot API';
  authValue = 'apiKey';
  documentationUrl = 'https://developers.hubspot.com/docs/api/intro-to-auth';

  properties = [
    {
      displayName: 'API Key (Deprecated)',
      name: 'apiKey',
      type: 'string' as const,
      default: '',
      required: true,
      typeOptions: { password: true },
      description: 'HubSpot API Key. Note: API keys were deprecated Nov 2022. Use App Token instead.',
    },
  ];

  test: ICredentialTestRequest = {
    request: {
      url: 'https://api.hubapi.com/account-info/v3/details',
      method: 'GET',
    },
  };
}

// Singleton instance
export const hubspotApiCredentials = new HubspotApi();
