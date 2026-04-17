// lib/nodes/credentials/hubspot/HubspotAppToken.credentials.ts
// Credenciales App Token para HubSpot (método recomendado),
// Adaptado desde n8n-nodes-base

import type { ICredentialType, ICredentialTestRequest } from '../types';

export class HubspotAppToken implements ICredentialType {
  name = 'hubspotAppToken';
  displayName = 'HubSpot App Token';
  authValue = 'appToken';
  documentationUrl = 'https://developers.hubspot.com/docs/api/private-apps';

  properties = [
    {
      displayName: 'App Token',
      name: 'appToken',
      type: 'string' as const,
      default: '',
      required: true,
      typeOptions: { password: true },
      description: 'HubSpot Private App Token. Create one in Settings > Integrations > Private Apps.',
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
export const hubspotAppTokenCredentials = new HubspotAppToken();
