// lib/nodes/credentials/googleCalendar/GoogleCalendarOAuth2Api.credentials.ts
import type { ICredentialType, ICredentialTestRequest } from '../types';

const scopes = [
  'https://www.googleapis.com/auth/calendar',
  'https://www.googleapis.com/auth/calendar.events',
];

export class GoogleCalendarOAuth2Api implements ICredentialType {
  name = 'googleCalendarOAuth2Api';
  displayName = 'Google Calendar OAuth2 API';
  authValue = 'oAuth2';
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
      default: '',
      required: true,
      typeOptions: { password: true },
      description: 'OAuth 2.0 Client Secret',
    },
    {
      displayName: 'Access Token',
      name: 'accessToken',
      type: 'string' as const,
      default: '',
      typeOptions: { password: true },
      description: 'Access token (obtained after OAuth flow)',
    },
    {
      displayName: 'Refresh Token',
      name: 'refreshToken',
      type: 'string' as const,
      default: '',
      typeOptions: { password: true },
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
      url: '/calendar/v3/users/me/calendarList',
      method: 'GET',
    },
  };
}

// Singleton instance
export const googleCalendarOAuth2ApiCredentials = new GoogleCalendarOAuth2Api();
