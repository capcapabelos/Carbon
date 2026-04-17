// lib/nodes/credentials/hubspot/index.ts
export { HubspotApi, hubspotApiCredentials } from './HubspotApi.credentials';
export { HubspotAppToken, hubspotAppTokenCredentials } from './HubspotAppToken.credentials';

export const hubspotCredentials = [
  'hubspotApi',
  'hubspotAppToken',
] as const;

export type HubspotCredentialType = typeof hubspotCredentials[number];

export const hubspotAuthValueMap = {
  apiKey: 'hubspotApi',
  appToken: 'hubspotAppToken',
} as const;
