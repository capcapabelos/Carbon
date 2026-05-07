// lib/nodes/credentials/zendesk/ZendeskOAuth2Api.credentials.ts
// Credenciales OAuth2 para Zendesk
// Adaptado desde n8n-nodes-base

import type { ICredentialType } from '../types';

export class ZendeskOAuth2Api implements ICredentialType {
  name = 'zendeskOAuth2Api';
  displayName = 'Zendesk OAuth2 API';
  authValue = 'oAuth2';
  documentationUrl = 'https://developer.zendesk.com/documentation/auth/auth-overview/';

  properties = [
    {
      displayName: 'Subdomain',
      name: 'subdomain',
      type: 'string' as const,
      default: '',
      required: true,
      placeholder: 'e.g. mycompany',
      description: 'Your Zendesk subdomain',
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
      default: '=https://{{$self.subdomain}}.zendesk.com/oauth/authorizations/new',
    },
    {
      displayName: 'Access Token URL',
      name: 'accessTokenUrl',
      type: 'hidden' as const,
      default: '=https://{{$self.subdomain}}.zendesk.com/oauth/tokens',
    },
    {
      displayName: 'Scope',
      name: 'scope',
      type: 'hidden' as const,
      default: 'read write',
    },
    {
      displayName: 'Authentication',
      name: 'authentication',
      type: 'hidden' as const,
      default: 'body',
    },
  ];
}

export const zendeskOAuth2ApiCredentials = new ZendeskOAuth2Api();
