// lib/nodes/credentials/googleSheets/GoogleSheetsTriggerOAuth2Api.credentials.ts
import type { ICredentialType, ICredentialTestRequest } from '../types';

const scopes = [
  'https://www.googleapis.com/auth/drive',
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/drive.metadata',
];

export class GoogleSheetsTriggerOAuth2Api implements ICredentialType {
  name = 'googleSheetsTriggerOAuth2Api';
  displayName = 'Google Sheets Trigger OAuth2 API';
  authValue = 'triggerOAuth2';
  documentationUrl = 'https://console.cloud.google.com/apis/credentials';
  extends = ['googleOAuth2Api'];
  
  properties = [
    {
      displayName: 'Client ID',
      name: 'clientId',
      type: 'string' as const,
      default: '',
      required: true,
      description: 'OAuth 2.0 Client ID from Google Cloud Console',
      placeholder: 'xxxxxxxxxxxx.apps.googleusercontent.com',
    },
    {
      displayName: 'Client Secret',
      name: 'clientSecret',
      type: 'string' as const,
      typeOptions: { password: true },
      default: '',
      required: true,
      description: 'OAuth 2.0 Client Secret',
    },
    {
      displayName: 'Access Token',
      name: 'accessToken',
      type: 'string' as const,
      typeOptions: { password: true },
      default: '',
      description: 'Access token (obtained after OAuth flow)',
    },
    {
      displayName: 'Refresh Token',
      name: 'refreshToken',
      type: 'string' as const,
      typeOptions: { password: true },
      default: '',
      description: 'Refresh token for automatic renewal',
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
      baseURL: 'https://www.googleapis.com',
      url: '/drive/v3/files',
      method: 'GET',
    },
  };
}

export const googleSheetsTriggerOAuth2ApiCredentials = new GoogleSheetsTriggerOAuth2Api();