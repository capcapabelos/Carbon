// lib/nodes/credentials/salesforce/SalesforceJwtApi.credentials.ts
import type { ICredentialType, ICredentialTestRequest } from '../types';

export class SalesforceJwtApi implements ICredentialType {
  name = 'salesforceJwtApi' as const;
  displayName = 'Salesforce JWT API';
  documentationUrl = 'salesforce';
  authValue = 'jwt';
  properties = [
    {
      displayName: 'Environment Type',
      name: 'environment',
      type: 'options' as const,
      options: [
        { name: 'Production', value: 'production' },
        { name: 'Sandbox', value: 'sandbox' },
      ],
      default: 'production',
    },
    {
      displayName: 'Client ID',
      name: 'clientId',
      type: 'string' as const,
      default: '',
      required: true,
      description: 'Consumer Key from Salesforce Connected App',
    },
    {
      displayName: 'Username',
      name: 'username',
      type: 'string' as const,
      default: '',
      required: true,
    },
    {
      displayName: 'Private Key',
      name: 'privateKey',
      type: 'string' as const,
      typeOptions: { password: true },
      default: '',
      required: true,
      description: 'PEM-formatted private key for JWT signing',
    },
  ];
  test: ICredentialTestRequest = {
    request: {
      baseURL:
        '={{$credentials?.environment === "sandbox" ? "https://test.salesforce.com" : "https://login.salesforce.com"}}',
      url: '/services/oauth2/userinfo',
      method: 'GET',
    },
  };
}

export const salesforceJwtApiCredentials = new SalesforceJwtApi();
