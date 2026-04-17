// lib/nodes/credentials/salesforce/index.ts
export { SalesforceOAuth2Api, salesforceOAuth2ApiCredentials } from './SalesforceOAuth2Api.credentials';
export { SalesforceJwtApi, salesforceJwtApiCredentials } from './SalesforceJwtApi.credentials';

export const salesforceCredentials = [
  'salesforceOAuth2Api',
  'salesforceJwtApi',
] as const;

export type SalesforceCredentialType = typeof salesforceCredentials[number];

export const salesforceAuthValueMap = {
  oAuth2: 'salesforceOAuth2Api',
  jwt: 'salesforceJwtApi',
} as const;
