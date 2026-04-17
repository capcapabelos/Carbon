// lib/nodes/credentials/quickbooks/QuickBooksOAuth2Api.credentials.ts
import type { ICredentialType } from '../types';

export class QuickBooksOAuth2Api implements ICredentialType {
  name = 'quickBooksOAuth2Api' as const;
  extends = ['oAuth2Api'];
  displayName = 'QuickBooks Online OAuth2 API';
  documentationUrl = 'quickbooks';
  authValue = 'oAuth2';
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
      default: 'https://appcenter.intuit.com/connect/oauth2',
    },
    {
      displayName: 'Access Token URL',
      name: 'accessTokenUrl',
      type: 'hidden' as const,
      default: 'https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer',
    },
    {
      displayName: 'Client ID',
      name: 'clientId',
      type: 'string' as const,
      default: '',
      required: true,
      description: 'OAuth2 Client ID from Intuit Developer Portal',
    },
    {
      displayName: 'Client Secret',
      name: 'clientSecret',
      type: 'string' as const,
      default: '',
      required: true,
      typeOptions: { password: true },
      description: 'OAuth2 Client Secret from Intuit Developer Portal',
    },
    {
      displayName: 'Scope',
      name: 'scope',
      type: 'hidden' as const,
      default: 'com.intuit.quickbooks.accounting',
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
      displayName: 'Environment',
      name: 'environment',
      type: 'options' as const,
      default: 'production',
      options: [
        { name: 'Production', value: 'production' },
        { name: 'Sandbox', value: 'sandbox' },
      ],
    },
  ];
}

export const quickBooksOAuth2ApiCredentials = new QuickBooksOAuth2Api();
