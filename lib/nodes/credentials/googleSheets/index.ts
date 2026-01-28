// lib/nodes/credentials/googleSheets/index.ts
export { GoogleSheetsOAuth2Api, googleSheetsOAuth2ApiCredentials } from './GoogleSheetsOAuth2Api.credentials';
export { GoogleSheetsTriggerOAuth2Api, googleSheetsTriggerOAuth2ApiCredentials } from './GoogleSheetsTriggerOAuth2Api.credentials';

export const googleSheetsCredentials = [
  'googleSheetsOAuth2Api',
  'googleSheetsTriggerOAuth2Api',
] as const;

export type GoogleSheetsCredentialType = typeof googleSheetsCredentials[number];

export const googleSheetsAuthValueMap = {
  oAuth2: 'googleSheetsOAuth2Api',
  triggerOAuth2: 'googleSheetsTriggerOAuth2Api',
} as const;