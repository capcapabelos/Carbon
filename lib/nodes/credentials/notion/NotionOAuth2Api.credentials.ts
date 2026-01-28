// lib/nodes/credentials/notion/NotionOAuth2Api.credentials.ts
// Credenciales OAuth2 para Notion

import type { ICredentialType, ICredentialTestRequest, IAuthenticateGeneric } from '../types';

export class NotionOAuth2Api implements ICredentialType {
  name = 'notionOAuth2Api';
  displayName = 'Notion OAuth2 API';
  authValue = 'oAuth2';
  documentationUrl = 'https://developers.notion.com/docs/authorization';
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
      default: 'https://api.notion.com/v1/oauth/authorize',
    },
    {
      displayName: 'Access Token URL',
      name: 'accessTokenUrl',
      type: 'hidden' as const,
      default: 'https://api.notion.com/v1/oauth/token',
    },
    {
      displayName: 'Client ID',
      name: 'clientId',
      type: 'string' as const,
      default: '',
      required: true,
      description: 'OAuth2 Client ID from Notion',
    },
    {
      displayName: 'Client Secret',
      name: 'clientSecret',
      type: 'string' as const,
      default: '',
      required: true,
      typeOptions: { password: true },
      description: 'OAuth2 Client Secret from Notion',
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
      default: 'header',
    },
    {
      displayName: 'Access Token',
      name: 'accessToken',
      type: 'hidden' as const,
      default: '',
    },
  ];

  authenticate: IAuthenticateGeneric = {
    type: 'generic',
    properties: {
      headers: {
        Authorization: 'Bearer {{accessToken}}',
        'Notion-Version': '2022-02-22',
      },
    },
  };

  test: ICredentialTestRequest = {
    request: {
      baseURL: 'https://api.notion.com/v1',
      url: '/users/me',
      method: 'GET',
    },
  };
}

// Singleton instance
export const notionOAuth2ApiCredentials = new NotionOAuth2Api();