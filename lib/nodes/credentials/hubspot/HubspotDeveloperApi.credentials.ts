// lib/nodes/credentials/hubspot/HubspotDeveloperApi.credentials.ts

import type { ICredentialType, ICredentialTestRequest } from '../types';

const scopes = [
  'crm.objects.contacts.read',
  'crm.schemas.contacts.read',
  'crm.objects.companies.read',
  'crm.schemas.companies.read',
  'crm.objects.deals.read',
  'crm.schemas.deals.read',
];

export class HubspotDeveloperApi implements ICredentialType {
  name = 'hubspotDeveloperApi';
  displayName = 'HubSpot Developer API';
  authValue = 'oAuth2';
  documentationUrl = 'https://developers.hubspot.com/docs/api/webhooks';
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
      default: 'https://app.hubspot.com/oauth/authorize',
      required: true,
    },
    {
      displayName: 'Access Token URL',
      name: 'accessTokenUrl',
      type: 'hidden' as const,
      default: 'https://api.hubapi.com/oauth/v1/token',
      required: true,
    },
    {
      displayName: 'Client ID',
      name: 'clientId',
      type: 'string' as const,
      default: '',
      required: true,
    },
    {
      displayName: 'Client Secret',
      name: 'clientSecret',
      type: 'string' as const,
      typeOptions: { password: true },
      default: '',
      required: true,
    },
    {
      displayName: 'Access Token',
      name: 'accessToken',
      type: 'string' as const,
      typeOptions: { password: true },
      default: '',
    },
    {
      displayName: 'Refresh Token',
      name: 'refreshToken',
      type: 'string' as const,
      typeOptions: { password: true },
      default: '',
    },
    {
      displayName: 'Developer API Key',
      name: 'apiKey',
      type: 'string' as const,
      typeOptions: { password: true },
      default: '',
      required: true,
    },
    {
      displayName: 'App ID',
      name: 'appId',
      type: 'string' as const,
      default: '',
      required: true,
    },
    {
      displayName: 'Scope',
      name: 'scope',
      type: 'hidden' as const,
      default: scopes.join(' '),
    },
    {
      displayName: 'Auth URI Query Parameters',
      name: 'authQueryParameters',
      type: 'hidden' as const,
      default: 'grant_type=authorization_code',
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
      baseURL: 'https://api.hubapi.com',
      url: '/crm/v3/objects/contacts?limit=1',
      method: 'GET',
    },
  };
}

export const hubspotDeveloperApiCredentials = new HubspotDeveloperApi();
