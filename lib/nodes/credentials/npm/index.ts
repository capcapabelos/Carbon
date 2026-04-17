// lib/nodes/credentials/npm/index.ts
// NPM credentials exports

export { 
  NpmApi, 
  npmApiCredentials,
  npmApiCredentialsProperties,
} from './NpmApi.credentials';

// ============================================================================
// CREDENTIALS ARRAY & AUTH MAP
// ============================================================================

import { NpmApi } from './NpmApi.credentials';

/**
 * All NPM credential types
 */
export const npmCredentials = [
  new NpmApi(),
] as const;

/**
 * Auth value map for NPM credentials
 */
export const npmAuthValueMap: Record<string, string> = {
  'npmApi': 'npmApi',
  'api': 'npmApi',
};

/**
 * NPM credential type union
 */
export type NpmCredentialType = 'npmApi';
