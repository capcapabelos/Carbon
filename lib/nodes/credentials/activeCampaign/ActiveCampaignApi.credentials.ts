// lib/nodes/credentials/activeCampaign/ActiveCampaignApi.credentials.ts
// Credenciales API para ActiveCampaign
// Adaptado desde n8n-nodes-base

import type { ICredentialType, ICredentialTestRequest } from '../types';

export class ActiveCampaignApi implements ICredentialType {
  name = 'activeCampaignApi';
  displayName = 'ActiveCampaign API';
  authValue = 'apiKey';
  documentationUrl = 'https://developers.activecampaign.com/reference/overview';

  properties = [
    {
      displayName: 'API URL',
      name: 'apiUrl',
      type: 'string' as const,
      default: '',
      required: true,
      placeholder: 'e.g. https://youraccountname.api-us1.com',
      description: 'Your ActiveCampaign API URL (found in Settings → Developer)',
    },
    {
      displayName: 'API Key',
      name: 'apiKey',
      type: 'string' as const,
      default: '',
      required: true,
      typeOptions: { password: true },
      description: 'Your ActiveCampaign API key',
    },
  ];

  test: ICredentialTestRequest = {
    request: {
      url: '={{$credentials.apiUrl}}/api/3/fields',
      method: 'GET',
    },
  };
}

export const activeCampaignApiCredentials = new ActiveCampaignApi();
