// lib/nodes/credentials/zendesk/index.ts
export { ZendeskApi, zendeskApiCredentials } from './ZendeskApi.credentials';
export { ZendeskOAuth2Api, zendeskOAuth2ApiCredentials } from './ZendeskOAuth2Api.credentials';

export const zendeskCredentials = ['zendeskApi', 'zendeskOAuth2Api'] as const;
export type ZendeskCredentialType = typeof zendeskCredentials[number];
export const zendeskAuthValueMap = {
  apiToken: 'zendeskApi',
  oAuth2: 'zendeskOAuth2Api',
} as const;
