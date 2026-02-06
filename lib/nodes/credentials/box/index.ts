// lib/nodes/credentials/box/index.ts
export { BoxOAuth2Api, boxOAuth2ApiCredentials } from './BoxOAuth2Api.credentials';

export const boxCredentials = [
  'boxOAuth2Api',
] as const;

export type BoxCredentialType = typeof boxCredentials[number];

export const boxAuthValueMap = {
  oAuth2: 'boxOAuth2Api',
} as const;