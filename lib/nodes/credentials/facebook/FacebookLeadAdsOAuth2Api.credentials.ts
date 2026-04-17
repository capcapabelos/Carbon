// lib/nodes/credentials/facebook/FacebookLeadAdsOAuth2Api.credentials.ts
import type { ICredentialType, ICredentialTestRequest } from '../types';

const scopes = [
  'leads_retrieval',
  'pages_show_list',
  'pages_manage_metadata',
  'pages_manage_ads',
  'business_management',
];

export class FacebookLeadAdsOAuth2Api implements ICredentialType {
  name = 'facebookLeadAdsOAuth2Api';
  displayName = 'Facebook Lead Ads OAuth2 API';
  authValue = 'oAuth2';
  documentationUrl = 'https://developers.facebook.com/docs/marketing-api/guides/lead-ads/';
  extends = ['oAuth2Api'];
  
  properties = [
    {
      displayName: 'Client ID',
      name: 'clientId',
      type: 'string' as const,
      default: '',
      required: true,
      description: 'Facebook App ID',
    },
    {
      displayName: 'Client Secret',
      name: 'clientSecret',
      type: 'string' as const,
      typeOptions: { password: true },
      default: '',
      required: true,
      description: 'Facebook App Secret',
    },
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
      default: 'https://www.facebook.com/v18.0/dialog/oauth',
    },
    {
      displayName: 'Access Token URL',
      name: 'accessTokenUrl',
      type: 'hidden' as const,
      default: 'https://graph.facebook.com/v18.0/oauth/access_token',
    },
    {
      displayName: 'Scope',
      name: 'scope',
      type: 'hidden' as const,
      default: scopes.join(' '),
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

export const facebookLeadAdsOAuth2ApiCredentials = new FacebookLeadAdsOAuth2Api();
