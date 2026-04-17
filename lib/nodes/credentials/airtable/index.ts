// lib/nodes/credentials/airtable/index.ts

export { AirtableApi, airtableApiCredentials } from './AirtableApi.credentials';
export { AirtableTokenApi, airtableTokenApiCredentials } from './AirtableTokenApi.credentials';
export { AirtableOAuth2Api, airtableOAuth2ApiCredentials } from './AirtableOAuth2Api.credentials';

export const airtableCredentials = [
  'airtableApi',
  'airtableTokenApi',
  'airtableOAuth2Api',
] as const;

export type AirtableCredentialType = typeof airtableCredentials[number];

export const airtableAuthValueMap = {
  apiKey: 'airtableApi',
  accessToken: 'airtableTokenApi',
  airtableTokenApi: 'airtableTokenApi',
  oAuth2: 'airtableOAuth2Api',
  airtableOAuth2Api: 'airtableOAuth2Api',
} as const;
