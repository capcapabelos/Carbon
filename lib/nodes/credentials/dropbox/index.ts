// lib/nodes/credentials/dropbox/index.ts
export { DropboxApi, dropboxApiCredentials } from './DropboxApi.credentials';
export { DropboxOAuth2Api, dropboxOAuth2ApiCredentials } from './DropboxOAuth2Api.credentials';

export const dropboxCredentials = [
  'dropboxApi',
  'dropboxOAuth2Api',
] as const;

export type DropboxCredentialType = typeof dropboxCredentials[number];

export const dropboxAuthValueMap = {
  accessToken: 'dropboxApi',
  oAuth2: 'dropboxOAuth2Api',
} as const;
