// lib/nodes/credentials/agileCrm/AgileCrmApi.credentials.ts
// Credenciales API para Agile CRM
// Requiere: email, apiKey, subdomain
// Adaptado desde n8n-nodes-base

import type { ICredentialType, ICredentialTestRequest } from '../types';

export class AgileCrmApi implements ICredentialType {
  name = 'agileCrmApi';
  displayName = 'Agile CRM API';
  authValue = 'apiKey';
  documentationUrl = 'https://github.com/agilecrm/rest-api';

  properties = [
    {
      displayName: 'Email',
      name: 'email',
      type: 'string' as const,
      default: '',
      required: true,
      description: 'The email address associated with your Agile CRM account',
    },
    {
      displayName: 'API Key',
      name: 'apiKey',
      type: 'string' as const,
      default: '',
      required: true,
      typeOptions: { password: true },
      description: 'Your Agile CRM REST API key (found in Admin Settings → API & Analytics)',
    },
    {
      displayName: 'Subdomain',
      name: 'subdomain',
      type: 'string' as const,
      default: '',
      required: true,
      placeholder: 'e.g. mycompany',
      description: 'Your Agile CRM subdomain (the part before .agilecrm.com)',
    },
  ];

  test: ICredentialTestRequest = {
    request: {
      url: '=https://{{$credentials.subdomain}}.agilecrm.com/dev/api/contacts?page_size=1',
      method: 'GET',
    },
  };
}

// Singleton instance
export const agileCrmApiCredentials = new AgileCrmApi();
