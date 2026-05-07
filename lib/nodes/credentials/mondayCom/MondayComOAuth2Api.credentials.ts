// lib/nodes/credentials/mondayCom/MondayComOAuth2Api.credentials.ts
// Credenciales OAuth2 para Monday.com
// Adaptado desde n8n-nodes-base

import type { ICredentialType } from '../types';

export class MondayComOAuth2Api implements ICredentialType {
  name = 'mondayComOAuth2Api';
  displayName = 'Monday.com OAuth2 API';
  authValue = 'oAuth2';
  documentationUrl = 'https://developer.monday.com/apps/docs/oauth';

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
      default: 'https://auth.monday.com/oauth2/authorize',
    },
    {
      displayName: 'Access Token URL',
      name: 'accessTokenUrl',
      type: 'hidden' as const,
      default: 'https://auth.monday.com/oauth2/token',
    },
    {
      displayName: 'Scope',
      name: 'scope',
      type: 'hidden' as const,
      default: 'me:read boards:read boards:write',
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
}

export const mondayComOAuth2ApiCredentials = new MondayComOAuth2Api();
