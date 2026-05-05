// lib/nodes/credentials/mondayCom/index.ts
export { MondayComApi, mondayComApiCredentials } from './MondayComApi.credentials';
export { MondayComOAuth2Api, mondayComOAuth2ApiCredentials } from './MondayComOAuth2Api.credentials';

export const mondayComCredentials = ['mondayComApi', 'mondayComOAuth2Api'] as const;
export type MondayComCredentialType = typeof mondayComCredentials[number];
export const mondayComAuthValueMap = {
  apiToken: 'mondayComApi',
  oAuth2: 'mondayComOAuth2Api',
} as const;
