// lib/nodes/credentials/youtube/YouTubeOAuth2Api.credentials.ts
// Credenciales OAuth2 para YouTube API

import type { ICredentialType, ICredentialTestRequest, IAuthenticateGeneric } from '../types';

// YouTube API Scopes
// https://developers.google.com/youtube/v3/guides/auth/client-side-web-apps#identify-access-scopes
const YOUTUBE_SCOPES = [
  'https://www.googleapis.com/auth/youtube',
  'https://www.googleapis.com/auth/youtubepartner',
  'https://www.googleapis.com/auth/youtube.force-ssl',
  'https://www.googleapis.com/auth/youtube.upload',
  'https://www.googleapis.com/auth/youtubepartner-channel-audit',
];

export class YouTubeOAuth2Api implements ICredentialType {
  name = 'youTubeOAuth2Api';
  displayName = 'YouTube OAuth2 API';
  authValue = 'oAuth2';
  documentationUrl = 'https://developers.google.com/youtube/v3/guides/auth/client-side-web-apps';
  extends = ['googleOAuth2Api'];
  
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
      description: 'OAuth2 Client Secret from Google Cloud Console',
    },
    {
      displayName: 'Scope',
      name: 'scope',
      type: 'hidden' as const,
      default: YOUTUBE_SCOPES.join(' '),
      description: 'YouTube API scopes',
    },
    {
      displayName: 'Auth URI Query Parameters',
      name: 'authQueryParameters',
      type: 'hidden' as const,
      default: 'access_type=offline&prompt=consent',
    },
    {
      displayName: 'Authentication',
      name: 'authentication',
      type: 'hidden' as const,
      default: 'body',
    },
    {
      displayName: 'Access Token',
      name: 'accessToken',
      type: 'hidden' as const,
      default: '',
    },
    {
      displayName: 'Refresh Token',
      name: 'refreshToken',
      type: 'hidden' as const,
      default: '',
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
      url: '/youtube/v3/channels?part=snippet&mine=true',
      method: 'GET',
    },
  };
}

// Singleton instance
export const youTubeOAuth2ApiCredentials = new YouTubeOAuth2Api();
