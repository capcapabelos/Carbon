// lib/nodes/credentials/googleSheets/index.ts
// Exportaciones de credenciales Google Sheets

import { 
  GoogleSheetsOAuth2Api, 
  googleSheetsOAuth2ApiCredentials 
} from './GoogleSheetsOAuth2Api.credentials';

// Re-exportar
export { GoogleSheetsOAuth2Api, googleSheetsOAuth2ApiCredentials };

// Tipos
export const googleSheetsCredentialTypes = ['googleSheetsOAuth2Api'] as const;
export type GoogleSheetsCredentialType = typeof googleSheetsCredentialTypes[number];

// Auth value map
export const googleSheetsAuthValueMap = {
  oAuth2: 'googleSheetsOAuth2Api',
} as const;

// Array de credenciales
export const googleSheetsCredentials = [googleSheetsOAuth2ApiCredentials];
