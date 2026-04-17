// lib/nodes/credentials/microsoft-sharepoint/MicrosoftSharePointOAuth2Api.credentials.ts

import type { ICredentialType, INodeProperties } from '../types';

export class MicrosoftSharePointOAuth2Api implements ICredentialType {
  name = 'microsoftSharePointOAuth2Api';
  displayName = 'Microsoft SharePoint OAuth2 API';
  documentationUrl = 'https://learn.microsoft.com/en-us/sharepoint/dev/apis/sharepoint-rest-graph';
  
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
      displayName: 'Subdomain',
      name: 'subdomain',
      type: 'string',
      default: '',
      required: true,
      description: 'The subdomain from your SharePoint URL. For example, in "https://tenant123.sharepoint.com", the subdomain is "tenant123".',
    },
    {
      displayName: 'Scope',
      name: 'scope',
      type: 'hidden',
      default: '=openid offline_access https://{{$self.subdomain}}.sharepoint.com/.default',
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
    {
      displayName: 'Microsoft Graph API Base URL',
      name: 'graphApiBaseUrl',
      type: 'hidden',
      default: 'https://graph.microsoft.com',
    },
  ];
}

export const microsoftSharePointOAuth2ApiCredentials = new MicrosoftSharePointOAuth2Api();
