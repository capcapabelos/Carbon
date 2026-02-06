// lib/nodes/credentials/box/BoxOAuth2Api.credentials.ts
// Credenciales OAuth2 para Box API
// Adaptado desde n8n-nodes-base

import type { ICredentialType, ICredentialTestRequest } from '../types';

export class BoxOAuth2Api implements ICredentialType {
  name = 'boxOAuth2Api';
  displayName = 'Box OAuth2 API';
  authValue = 'oAuth2';
  documentationUrl = 'https://developer.box.com/guides/authentication/oauth2/';
  extends = ['oAuth2Api'];

  properties = [
    {
      displayName: 'Grant Type',
      name: 'grantType',
      type: 'hidden' as const,
      default: 'authorizationCode',
    },
    {
      displayName: 'Authorization URL',
      name: 'authUrl',
      type: 'hidden' as const,
      default: 'https://account.box.com/api/oauth2/authorize',
      required: true,
    },
    {
      displayName: 'Access Token URL',
      name: 'accessTokenUrl',
      type: 'hidden' as const,
      default: 'https://api.box.com/oauth2/token',
      required: true,
    },
    {
      displayName: 'Client ID',
      name: 'clientId',
      type: 'string' as const,
      default: '',
      required: true,
      description: 'Box OAuth2 Application Client ID',
    },
    {
      displayName: 'Client Secret',
      name: 'clientSecret',
      type: 'string' as const,
      default: '',
      required: true,
      typeOptions: { password: true },
      description: 'Box OAuth2 Application Client Secret',
    },
    {
      displayName: 'Scope',
      name: 'scope',
      type: 'hidden' as const,
      default: '',
    },
    {
      displayName: 'Auth URI Query Parameters',
      name: 'authQueryParameters',
      type: 'hidden' as const,
      default: '',
    },
    {
      displayName: 'Authentication',
      name: 'authentication',
      type: 'hidden' as const,
      default: 'body',
    },
  ];

  test: ICredentialTestRequest = {
    request: {
      url: 'https://api.box.com/2.0/users/me',
      method: 'GET',
    },
  };
}

// Singleton instance
export const boxOAuth2ApiCredentials = new BoxOAuth2Api();