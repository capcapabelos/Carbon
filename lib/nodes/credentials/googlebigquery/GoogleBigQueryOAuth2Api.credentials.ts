// lib/nodes/credentials/googlebigquery/GoogleBigQueryOAuth2Api.credentials.ts
// Google BigQuery OAuth2 Credentials - Campos completos sin herencia

import type { ICredentialType, INodeProperties } from '../types';

const scopes = [
  'https://www.googleapis.com/auth/bigquery',
  'https://www.googleapis.com/auth/cloud-platform',
  'https://www.googleapis.com/auth/drive',
];

export const googleBigQueryOAuth2Properties: INodeProperties[] = [
  {
    displayName: 'Client ID',
    name: 'clientId',
    type: 'string',
    default: '',
    required: true,
    placeholder: 'xxxx.apps.googleusercontent.com',
    description: 'The Client ID from Google Cloud Console',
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
    description: 'The Client Secret from Google Cloud Console',
  },
  {
    displayName: 'Project ID',
    name: 'projectId',
    type: 'string',
    default: '',
    placeholder: 'my-gcp-project',
    description: 'The Google Cloud Project ID (optional, can be specified per query)',
  },
];

export class GoogleBigQueryOAuth2Api implements ICredentialType {
  name = 'googleBigQueryOAuth2Api';
  displayName = 'Google BigQuery OAuth2 API';
  documentationUrl = 'https://cloud.google.com/bigquery/docs/authentication';
  
  // Para el sistema de tabs
  authValue = 'oAuth2';

  properties: INodeProperties[] = [
    ...googleBigQueryOAuth2Properties,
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
      default: 'https://accounts.google.com/o/oauth2/v2/auth',
    },
    {
      displayName: 'Access Token URL',
      name: 'accessTokenUrl',
      type: 'hidden',
      default: 'https://oauth2.googleapis.com/token',
    },
    {
      displayName: 'Scope',
      name: 'scope',
      type: 'hidden',
      default: scopes.join(' '),
    },
    {
      displayName: 'Auth URI Query Parameters',
      name: 'authQueryParameters',
      type: 'hidden',
      default: 'access_type=offline&prompt=consent',
    },
    {
      displayName: 'Authentication',
      name: 'authentication',
      type: 'hidden',
      default: 'body',
    },
  ];
}

export const googleBigQueryOAuth2ApiCredentials = new GoogleBigQueryOAuth2Api();
