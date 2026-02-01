// lib/nodes/credentials/microsoft-todo/MicrosoftToDoOAuth2Api.credentials.ts

import type { ICredentialType, INodeProperties } from '../types';

export class MicrosoftToDoOAuth2Api implements ICredentialType {
  name = 'microsoftToDoOAuth2Api';
  displayName = 'Microsoft To Do OAuth2 API';
  documentationUrl = 'https://docs.n8n.io/integrations/builtin/credentials/microsoft/';
  
  extends = ['microsoftOAuth2Api'];
  
  // Para el sistema de tabs
  authValue = 'oAuth2';

  properties: INodeProperties[] = [
    {
      displayName: 'Grant Type',
      name: 'grantType',
      type: 'hidden',
      default: 'authorizationCode',
    },
    {
      displayName: 'Authorization URL',
      name: 'authUrl',
      type: 'hidden',
      default: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    },
    {
      displayName: 'Access Token URL',
      name: 'accessTokenUrl',
      type: 'hidden',
      default: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    },
    {
      displayName: 'Scope',
      name: 'scope',
      type: 'hidden',
      default: 'openid offline_access Tasks.ReadWrite',
    },
    {
      displayName: 'Auth URI Query Parameters',
      name: 'authQueryParameters',
      type: 'hidden',
      default: '',
    },
    {
      displayName: 'Authentication',
      name: 'authentication',
      type: 'hidden',
      default: 'body',
    },
  ];
}

export const microsoftToDoOAuth2ApiCredentials = new MicrosoftToDoOAuth2Api();