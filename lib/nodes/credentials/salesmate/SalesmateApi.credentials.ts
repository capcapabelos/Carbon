// lib/nodes/credentials/salesmate/SalesmateApi.credentials.ts
// Credenciales API para Salesmate
// Adaptado desde n8n-nodes-base

import type { ICredentialType, ICredentialTestRequest } from '../types';

export class SalesmateApi implements ICredentialType {
  name = 'salesmateApi';
  displayName = 'Salesmate API';
  authValue = 'apiKey';
  documentationUrl = 'https://apidocs.salesmate.io/';

  properties = [
    {
      displayName: 'Session Token',
      name: 'sessionToken',
      type: 'string' as const,
      default: '',
      required: true,
      typeOptions: { password: true },
      description: 'Your Salesmate session token',
    },
    {
      displayName: 'API Key (Access Key)',
      name: 'apiKey',
      type: 'string' as const,
      default: '',
      required: true,
      typeOptions: { password: true },
      description: 'Your Salesmate access key',
    },
    {
      displayName: 'URL',
      name: 'url',
      type: 'string' as const,
      default: '',
      required: true,
      placeholder: 'e.g. https://mycompany.salesmate.io',
      description: 'Your Salesmate instance URL',
    },
  ];

  test: ICredentialTestRequest = {
    request: {
      url: '={{$credentials.url}}/apis/v3/companies?rows=1',
      method: 'GET',
    },
  };
}

export const salesmateApiCredentials = new SalesmateApi();
