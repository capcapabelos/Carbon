// lib/nodes/credentials/youtube/index.ts
// Exports de credenciales YouTube

import type { ICredentialType } from '../types';
import { YouTubeOAuth2Api, youTubeOAuth2ApiCredentials } from './YouTubeOAuth2Api.credentials';

// Re-export clases e instancias
export { YouTubeOAuth2Api, youTubeOAuth2ApiCredentials };

// ============================================================================
// CREDENTIAL TYPES
// ============================================================================

export type YouTubeCredentialType = 'youTubeOAuth2Api';

// ============================================================================
// COLLECTIONS
// ============================================================================

/**
 * Todas las credenciales de YouTube
 */
export const youtubeCredentials: ICredentialType[] = [
  youTubeOAuth2ApiCredentials,
];

/**
 * Mapa de authValue → credentialName
 */
export const youtubeAuthValueMap: Record<string, string> = {
  'oAuth2': 'youTubeOAuth2Api',
  'oauth2': 'youTubeOAuth2Api',
};

/**
 * Obtener credencial por authValue
 */
export function getYouTubeCredentialByAuth(authValue: string): ICredentialType | undefined {
  const credName = youtubeAuthValueMap[authValue];
  if (!credName) return undefined;
  return youtubeCredentials.find(c => c.name === credName);
}
