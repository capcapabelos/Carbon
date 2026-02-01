// lib/nodes/credentials/microsoft/MicrosoftOAuth2Api.credentials.ts

import type { ICredentialType, INodeProperties } from '../types';

export class MicrosoftOAuth2Api implements ICredentialType {
  name = 'microsoftOAuth2Api';
  displayName = 'Microsoft OAuth2 API';
  documentationUrl = 'https://docs.n8n.io/integrations/builtin/credentials/microsoft/';
  icon = 'file:icons/microsoft.svg';

  // Para el sistema de tabs
  authValue = 'oAuth2';

  properties: INodeProperties[] = [
    // 🔥 Campos OAuth2 visibles (requeridos)
    {
      displayName: 'Client ID',
      name: 'clientId',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx',
      description: 'The Application (client) ID from Azure Portal',
    },
    {
      displayName: 'Client Secret',
      name: 'clientSecret',
      type: 'string',
      typeOptions: { password: true },
      default: '',
      required: true,
      description: 'The client secret value from Azure Portal',
    },
    {
      displayName: 'Tenant ID',
      name: 'tenantId',
      type: 'string',
      default: 'common',
      placeholder: 'common or your-tenant-id',
      description: 'Use "common" for multi-tenant apps, or your specific tenant ID',
    },
    // Campos ocultos (configuración interna)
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
      displayName: 'Auth URI Query Parameters',
      name: 'authQueryParameters',
      type: 'hidden',
      default: 'response_mode=query',
    },
    {
      displayName: 'Authentication',
      name: 'authentication',
      type: 'hidden',
      default: 'body',
    },
  ];
}

export const microsoftOAuth2ApiCredentials = new MicrosoftOAuth2Api();