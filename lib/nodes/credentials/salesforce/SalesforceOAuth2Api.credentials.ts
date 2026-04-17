// lib/nodes/credentials/salesforce/SalesforceOAuth2Api.credentials.ts
import type { ICredentialType, ICredentialTestRequest } from '../types';

export class SalesforceOAuth2Api implements ICredentialType {
  name = 'salesforceOAuth2Api' as const;
  extends = ['oAuth2Api'];
  displayName = 'Salesforce OAuth2 API';
  documentationUrl = 'salesforce';
  authValue = 'oAuth2';
  properties = [
    {
      displayName: 'Grant Type',
      name: 'grantType',
      type: 'hidden' as const,
      default: 'pkce',
    },
    {
      displayName: 'Environment Type',
      name: 'environment',
      type: 'options' as const,
      options: [
        { name: 'Production', value: 'production' },
        { name: 'Sandbox', value: 'sandbox' },
      ],
      default: 'production',
    },
    {
      displayName: 'Authorization URL',
      name: 'authUrl',
      type: 'hidden' as const,
      required: true,
      default:
        '={{ $self["environment"] === "sandbox" ? "https://test.salesforce.com/services/oauth2/authorize?prompt=login" : "https://login.salesforce.com/services/oauth2/authorize?prompt=login" }}',
    },
    {
      displayName: 'Access Token URL',
      name: 'accessTokenUrl',
      type: 'hidden' as const,
      required: true,
      default:
        '={{ $self["environment"] === "sandbox" ? "https://test.salesforce.com/services/oauth2/token" : "https://login.salesforce.com/services/oauth2/token" }}',
    },
    {
      displayName: 'Client ID',
      name: 'clientId',
      type: 'string' as const,
      default: '',
      required: true,
      description: 'Consumer Key from Salesforce Connected App',
    },
    {
      displayName: 'Client Secret',
      name: 'clientSecret',
      type: 'string' as const,
      default: '',
      required: true,
      typeOptions: { password: true },
      description: 'Consumer Secret from Salesforce Connected App',
    },
    {
      displayName: 'Scope',
      name: 'scope',
      type: 'hidden' as const,
      default: 'full refresh_token',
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
  ];
}

export const salesforceOAuth2ApiCredentials = new SalesforceOAuth2Api();
