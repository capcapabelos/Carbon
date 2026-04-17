// lib/nodes/credentials/quickbooks/index.ts
export { QuickBooksOAuth2Api, quickBooksOAuth2ApiCredentials } from './QuickBooksOAuth2Api.credentials';

export const quickBooksCredentials = [
  'quickBooksOAuth2Api',
] as const;

export type QuickBooksCredentialType = typeof quickBooksCredentials[number];

export const quickBooksAuthValueMap = {
  oAuth2: 'quickBooksOAuth2Api',
} as const;
