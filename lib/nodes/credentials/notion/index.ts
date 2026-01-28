// lib/nodes/credentials/notion/index.ts
// Exports de credenciales Notion

import type { ICredentialType } from '../types';
import { NotionApi, notionApiCredentials } from './NotionApi.credentials';
import { NotionOAuth2Api, notionOAuth2ApiCredentials } from './NotionOAuth2Api.credentials';

// Re-export clases e instancias
export { NotionApi, notionApiCredentials };
export { NotionOAuth2Api, notionOAuth2ApiCredentials };

// ============================================================================
// CREDENTIAL TYPES
// ============================================================================

export type NotionCredentialType = 'notionApi' | 'notionOAuth2Api';

// ============================================================================
// COLLECTIONS
// ============================================================================

/**
 * Todas las credenciales de Notion
 */
export const notionCredentials: ICredentialType[] = [
  notionApiCredentials,
  notionOAuth2ApiCredentials,
];

/**
 * Mapa de authValue → credentialName
 */
export const notionAuthValueMap: Record<string, string> = {
  'apiKey': 'notionApi',
  'api_key': 'notionApi',
  'oAuth2': 'notionOAuth2Api',
  'oauth2': 'notionOAuth2Api',
};

/**
 * Obtener credencial por authValue
 */
export function getNotionCredentialByAuth(authValue: string): ICredentialType | undefined {
  const credName = notionAuthValueMap[authValue];
  if (!credName) return undefined;
  return notionCredentials.find(c => c.name === credName);
}