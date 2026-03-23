import type { ICredentialType, ICredentialTestRequest, IAuthenticateGeneric } from '../types';

export class GoogleDriveOAuth2Api implements ICredentialType {
  name = 'googleDriveOAuth2Api';
  displayName = 'Google Drive OAuth2';
  authValue = 'oauth2';
  documentationUrl = 'https://console.cloud.google.com/apis/credentials';

  properties = [
    {
      displayName: 'Client ID',
      name: 'clientId',
      type: 'string' as const,
      default: '',
      required: true,
      description: 'OAuth2 Client ID from Google Cloud Console',
    },
    {
      displayName: 'Client Secret',
      name: 'clientSecret',
      type: 'string' as const,
      default: '',
      required: true,
      typeOptions: { password: true },
      description: 'OAuth2 Client Secret',
    },
    {
      displayName: 'Access Token',
      name: 'accessToken',
      type: 'string' as const,
      default: '',
      required: true,
      typeOptions: { password: true },
      description: 'OAuth2 access token',
    },
    {
      displayName: 'Refresh Token',
      name: 'refreshToken',
      type: 'string' as const,
      default: '',
      typeOptions: { password: true },
      description: 'OAuth2 refresh token for automatic renewal',
    },
  ];

  authenticate: IAuthenticateGeneric = {
    type: 'generic',
    properties: {
      headers: {
        Authorization: 'Bearer {{accessToken}}',
      },
    },
  };

  test: ICredentialTestRequest = {
    request: {
      baseURL: 'https://www.googleapis.com',
      url: '/drive/v3/about?fields=user',
      method: 'GET',
    },
  };
}

export const googleDriveOAuth2ApiCredentials = new GoogleDriveOAuth2Api();
