// lib/nodes/credentials/linear/LinearOAuth2Api.credentials.ts
// Linear OAuth2 Credentials - Campos completos sin herencia

import type { ICredentialType, INodeProperties } from '../types';

export const linearOAuth2Properties: INodeProperties[] = [
  {
    displayName: 'Client ID',
    name: 'clientId',
    type: 'string',
    default: '',
    required: true,
    description: 'The Client ID from your Linear OAuth2 application',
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
    description: 'The Client Secret from your Linear OAuth2 application',
  },
];

export class LinearOAuth2Api implements ICredentialType {
  name = 'linearOAuth2Api';
  displayName = 'Linear OAuth2 API';
  documentationUrl = 'https://developers.linear.app/docs/oauth/authentication';
  
  // Para el sistema de tabs
  authValue = 'oAuth2';

  properties: INodeProperties[] = [
    ...linearOAuth2Properties,
    // Campos adicionales visibles
    {
      displayName: 'Actor',
      name: 'actor',
      type: 'options',
      options: [
        {
          name: 'User',
          value: 'user',
          description: 'Resources are created as the user who authorized the application',
        },
        {
          name: 'Application',
          value: 'application',
          description: 'Resources are created as the application',
        },
      ],
      default: 'user',
      description: 'Who creates resources via the API',
    },
    {
      displayName: 'Include Admin Scope',
      name: 'includeAdminScope',
      type: 'boolean',
      default: false,
      description: 'Grants the "Admin" scope. Needed to create webhooks.',
    },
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
      default: 'https://linear.app/oauth/authorize',
    },
    {
      displayName: 'Access Token URL',
      name: 'accessTokenUrl',
      type: 'hidden',
      default: 'https://api.linear.app/oauth/token',
    },
    {
      displayName: 'Scope',
      name: 'scope',
      type: 'hidden',
      default: 'read write issues:create comments:create',
    },
    {
      displayName: 'Auth URI Query Parameters',
      name: 'authQueryParameters',
      type: 'hidden',
      default: 'actor=user',
    },
    {
      displayName: 'Authentication',
      name: 'authentication',
      type: 'hidden',
      default: 'body',
    },
  ];
}

export const linearOAuth2ApiCredentials = new LinearOAuth2Api();
