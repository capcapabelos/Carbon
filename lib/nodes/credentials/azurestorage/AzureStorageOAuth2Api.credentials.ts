// lib/nodes/credentials/azurestorage/AzureStorageOAuth2Api.credentials.ts
import type { ICredentialType, ICredentialTestRequest, IAuthenticateGeneric } from '../types';

export class AzureStorageOAuth2Api implements ICredentialType {
  name = 'azureStorageOAuth2Api';
  displayName = 'Azure Storage (OAuth2)';
  authValue = 'oauth2';
  documentationUrl = 'https://portal.azure.com';

  properties = [
    {
      displayName: 'Client ID',
      name: 'clientId',
      type: 'string' as const,
      default: '',
      required: true,
      description: 'App registration Client ID from Azure Portal',
    },
    {
      displayName: 'Client Secret',
      name: 'clientSecret',
      type: 'string' as const,
      default: '',
      required: true,
      typeOptions: { password: true },
      description: 'App registration Client Secret',
    },
    {
      displayName: 'Tenant ID',
      name: 'tenantId',
      type: 'string' as const,
      default: '',
      required: true,
      description: 'Azure AD Tenant ID',
    },
    {
      displayName: 'Access Token',
      name: 'accessToken',
      type: 'string' as const,
      default: '',
      required: true,
      typeOptions: { password: true },
      description: 'OAuth2 access token',
    },
    {
      displayName: 'Refresh Token',
      name: 'refreshToken',
      type: 'string' as const,
      default: '',
      typeOptions: { password: true },
      description: 'OAuth2 refresh token',
    },
  ];

  authenticate: IAuthenticateGeneric = {
    type: 'generic',
    properties: {
      headers: {
        Authorization: 'Bearer {{accessToken}}',
      },
    },
  };

  test: ICredentialTestRequest = {
    request: {
      method: 'POST',
      url: '/test-connection',
      body: { type: 'azurestorage' },
    },
  };
}

export const azureStorageOAuth2ApiCredentials = new AzureStorageOAuth2Api();
