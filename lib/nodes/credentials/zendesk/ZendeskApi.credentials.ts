// lib/nodes/credentials/zendesk/ZendeskApi.credentials.ts
// Credenciales API Token para Zendesk
// Adaptado desde n8n-nodes-base

import type { ICredentialType, ICredentialTestRequest } from '../types';

export class ZendeskApi implements ICredentialType {
  name = 'zendeskApi';
  displayName = 'Zendesk API';
  authValue = 'apiToken';
  documentationUrl = 'https://developer.zendesk.com/api-reference/';

  properties = [
    {
      displayName: 'Subdomain',
      name: 'subdomain',
      type: 'string' as const,
      default: '',
      required: true,
      placeholder: 'e.g. mycompany',
      description: 'Your Zendesk subdomain (the part before .zendesk.com)',
    },
    {
      displayName: 'Email',
      name: 'email',
      type: 'string' as const,
      default: '',
      required: true,
      placeholder: 'name@email.com',
      description: 'The email address associated with your Zendesk account',
    },
    {
      displayName: 'API Token',
      name: 'apiToken',
      type: 'string' as const,
      default: '',
      required: true,
      typeOptions: { password: true },
      description: 'Your Zendesk API token (found in Admin → Channels → API)',
    },
  ];

  test: ICredentialTestRequest = {
    request: {
      url: '=https://{{$credentials.subdomain}}.zendesk.com/api/v2/tickets.json?per_page=1',
      method: 'GET',
    },
  };
}

export const zendeskApiCredentials = new ZendeskApi();
