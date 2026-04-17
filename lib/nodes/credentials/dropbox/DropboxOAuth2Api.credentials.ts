// lib/nodes/credentials/dropbox/DropboxOAuth2Api.credentials.ts
import type { ICredentialType, ICredentialTestRequest } from '../types';

const scopes = ['files.content.write', 'files.content.read', 'sharing.read', 'account_info.read'];

export class DropboxOAuth2Api implements ICredentialType {
  name = 'dropboxOAuth2Api';
  displayName = 'Dropbox OAuth2 API';
  authValue = 'oAuth2';
  documentationUrl = 'https://www.dropbox.com/developers/apps';
  extends = ['oAuth2Api'];
  
  properties = [
    {
      displayName: 'Client ID',
      name: 'clientId',
      type: 'string' as const,
      default: '',
      required: true,
      description: 'OAuth2 App Key from Dropbox',
    },
    {
      displayName: 'Client Secret',
      name: 'clientSecret',
      type: 'string' as const,
      typeOptions: { password: true },
      default: '',
      required: true,
      description: 'OAuth2 App Secret from Dropbox',
    },
    {
      displayName: 'App Access Type',
      name: 'accessType',
      type: 'options' as const,
      options: [
        {
          name: 'App Folder',
          value: 'folder',
        },
        {
          name: 'Full Dropbox',
          value: 'full',
        },
      ],
      default: 'full',
      description: 'The access type of your Dropbox app',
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
      default: 'https://www.dropbox.com/oauth2/authorize',
    },
    {
      displayName: 'Access Token URL',
      name: 'accessTokenUrl',
      type: 'hidden' as const,
      default: 'https://api.dropboxapi.com/oauth2/token',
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
      baseURL: 'https://api.dropboxapi.com/2',
      url: '/users/get_current_account',
      method: 'POST',
    },
  };
}

export const dropboxOAuth2ApiCredentials = new DropboxOAuth2Api();
