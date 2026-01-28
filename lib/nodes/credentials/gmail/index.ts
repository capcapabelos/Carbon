// lib/nodes/credentials/gmail/index.ts

export { GmailOAuth2Api, gmailOAuth2ApiCredentials } from './GmailOAuth2Api.credentials';

export const gmailCredentials = [
  'gmailOAuth2',
] as const;

export type GmailCredentialType = typeof gmailCredentials[number];

export const gmailAuthValueMap = {
  oAuth2: 'gmailOAuth2',
  gmailOAuth2: 'gmailOAuth2',
} as const;