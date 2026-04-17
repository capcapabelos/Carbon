// lib/nodes/credentials/dropbox/DropboxApi.credentials.ts
import type { ICredentialType, ICredentialTestRequest, IAuthenticateGeneric } from '../types';

export class DropboxApi implements ICredentialType {
  name = 'dropboxApi';
  displayName = 'Dropbox API';
  authValue = 'accessToken';
  documentationUrl = 'https://www.dropbox.com/developers/apps';
  
  properties = [
    {
      displayName: 'Access Token',
      name: 'accessToken',
      type: 'string' as const,
      typeOptions: { password: true },
      default: '',
      required: true,
      description: 'Dropbox access token from your app',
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
      baseURL: 'https://api.dropboxapi.com/2',
      url: '/users/get_current_account',
      method: 'POST',
    },
  };
}

export const dropboxApiCredentials = new DropboxApi();
