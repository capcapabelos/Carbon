// lib/nodes/credentials/facebook/FacebookGraphApi.credentials.ts
import type { ICredentialType, ICredentialTestRequest, IAuthenticateGeneric } from '../types';

export class FacebookGraphApi implements ICredentialType {
  name = 'facebookGraphApi';
  displayName = 'Facebook Graph API';
  authValue = 'accessToken';
  documentationUrl = 'https://developers.facebook.com/docs/graph-api/';
  
  properties = [
    {
      displayName: 'Access Token',
      name: 'accessToken',
      type: 'string' as const,
      typeOptions: { password: true },
      default: '',
      required: true,
      description: 'Facebook Graph API access token',
      hint: 'Get from Facebook Developer Portal or Graph API Explorer',
    },
  ];

  authenticate: IAuthenticateGeneric = {
    type: 'generic',
    properties: {
      qs: {
        access_token: '{{accessToken}}',
      },
    },
  };

  test: ICredentialTestRequest = {
    request: {
      baseURL: 'https://graph.facebook.com/v18.0',
      url: '/me',
      method: 'GET',
    },
  };
}

export const facebookGraphApiCredentials = new FacebookGraphApi();
