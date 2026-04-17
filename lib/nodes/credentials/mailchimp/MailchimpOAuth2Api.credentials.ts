// lib/nodes/credentials/mailchimp/MailchimpOAuth2Api.credentials.ts
// Mailchimp OAuth2 Credentials - Campos completos sin herencia

import type { ICredentialType, INodeProperties } from '../types';

export const mailchimpOAuth2Properties: INodeProperties[] = [
  {
    displayName: 'Client ID',
    name: 'clientId',
    type: 'string',
    default: '',
    required: true,
    description: 'The Client ID from your Mailchimp OAuth2 application',
  },
  {
    displayName: 'Client Secret',
    name: 'clientSecret',
    type: 'string',
    typeOptions: {
      password: true,
    },
    default: '',
    required: true,
    description: 'The Client Secret from your Mailchimp OAuth2 application',
  },
];

export class MailchimpOAuth2Api implements ICredentialType {
  name = 'mailchimpOAuth2Api';
  displayName = 'Mailchimp OAuth2 API';
  documentationUrl = 'https://mailchimp.com/developer/marketing/guides/access-user-data-oauth-2/';
  
  // Para el sistema de tabs
  authValue = 'oAuth2';

  properties: INodeProperties[] = [
    ...mailchimpOAuth2Properties,
    // Campos OAuth2 ocultos (configuración automática)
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
      default: 'https://login.mailchimp.com/oauth2/authorize',
    },
    {
      displayName: 'Access Token URL',
      name: 'accessTokenUrl',
      type: 'hidden',
      default: 'https://login.mailchimp.com/oauth2/token',
    },
    {
      displayName: 'Metadata URL',
      name: 'metadataUrl',
      type: 'hidden',
      default: 'https://login.mailchimp.com/oauth2/metadata',
    },
    {
      displayName: 'Scope',
      name: 'scope',
      type: 'hidden',
      default: '',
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

export const mailchimpOAuth2ApiCredentials = new MailchimpOAuth2Api();
