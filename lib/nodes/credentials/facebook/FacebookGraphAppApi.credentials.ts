// lib/nodes/credentials/facebook/FacebookGraphAppApi.credentials.ts
import type { ICredentialType, ICredentialTestRequest } from '../types';

export class FacebookGraphAppApi implements ICredentialType {
  name = 'facebookGraphAppApi';
  displayName = 'Facebook Graph API (App)';
  authValue = 'appToken';
  documentationUrl = 'https://developers.facebook.com/docs/graph-api/';
  extends = ['facebookGraphApi'];
  
  properties = [
    {
      displayName: 'Access Token',
      name: 'accessToken',
      type: 'string' as const,
      typeOptions: { password: true },
      default: '',
      required: true,
      description: 'Facebook Graph API access token',
    },
    {
      displayName: 'App Secret',
      name: 'appSecret',
      type: 'string' as const,
      typeOptions: { password: true },
      default: '',
      description: 'App Secret for webhook signature verification (optional)',
      hint: 'When set, the node will verify webhook payload signatures',
    },
  ];

  test: ICredentialTestRequest = {
    request: {
      baseURL: 'https://graph.facebook.com/v18.0',
      url: '/me',
      method: 'GET',
    },
  };
}

export const facebookGraphAppApiCredentials = new FacebookGraphAppApi();
