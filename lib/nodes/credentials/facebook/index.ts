// lib/nodes/credentials/facebook/index.ts
export { FacebookGraphApi, facebookGraphApiCredentials } from './FacebookGraphApi.credentials';
export { FacebookGraphAppApi, facebookGraphAppApiCredentials } from './FacebookGraphAppApi.credentials';
export { FacebookLeadAdsOAuth2Api, facebookLeadAdsOAuth2ApiCredentials } from './FacebookLeadAdsOAuth2Api.credentials';

export const facebookCredentials = [
  'facebookGraphApi',
  'facebookGraphAppApi',
  'facebookLeadAdsOAuth2Api',
] as const;

export type FacebookCredentialType = typeof facebookCredentials[number];

export const facebookAuthValueMap = {
  accessToken: 'facebookGraphApi',
  appToken: 'facebookGraphAppApi',
  oAuth2: 'facebookLeadAdsOAuth2Api',
} as const;
