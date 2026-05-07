// lib/nodes/credentials/freshdesk/FreshdeskApi.credentials.ts
// Credenciales API para Freshdesk
// Adaptado desde n8n-nodes-base

import type { ICredentialType, ICredentialTestRequest } from '../types';

export class FreshdeskApi implements ICredentialType {
  name = 'freshdeskApi';
  displayName = 'Freshdesk API';
  authValue = 'apiKey';
  documentationUrl = 'https://developers.freshdesk.com/api/';

  properties = [
    {
      displayName: 'API Key',
      name: 'apiKey',
      type: 'string' as const,
      default: '',
      required: true,
      typeOptions: { password: true },
      description: 'Your Freshdesk API key (found in Profile Settings)',
    },
    {
      displayName: 'Domain',
      name: 'domain',
      type: 'string' as const,
      default: '',
      required: true,
      placeholder: 'e.g. mycompany',
      description: 'Your Freshdesk subdomain (the part before .freshdesk.com)',
    },
  ];

  test: ICredentialTestRequest = {
    request: {
      url: '=https://{{$credentials.domain}}.freshdesk.com/api/v2/tickets?per_page=1',
      method: 'GET',
    },
  };
}

export const freshdeskApiCredentials = new FreshdeskApi();
