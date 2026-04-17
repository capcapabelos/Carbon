// lib/nodes/credentials/Webhook/index.ts
// HTTP Auth credentials exports (for Webhook node)

export { 
  HttpBasicAuth, 
  httpBasicAuthCredentials,
  httpBasicAuthCredentialsProperties,
} from './WebhookBasicAuth.credentials';

export { 
  HttpHeaderAuth, 
  httpHeaderAuthCredentials,
  httpHeaderAuthCredentialsProperties,
} from './WebhookHeaderAuth.credentials';

export { 
  JwtAuth, 
  jwtAuthCredentials,
  jwtAuthCredentialsProperties,
} from './JwtAuth.credentials';

// ============================================================================
// CREDENTIALS ARRAY & AUTH MAP
// ============================================================================

import { HttpBasicAuth } from './WebhookBasicAuth.credentials';
import { HttpHeaderAuth } from './WebhookHeaderAuth.credentials';
import { JwtAuth } from './JwtAuth.credentials';

/**
 * All HTTP Auth credential types (for Webhook)
 */
export const httpAuthCredentials = [
  new HttpBasicAuth(),
  new HttpHeaderAuth(),
  new JwtAuth(),
] as const;

/**
 * Auth value map for HTTP Auth credentials
 */
export const httpAuthValueMap: Record<string, string> = {
  'httpBasicAuth': 'httpBasicAuth',
  'basicAuth': 'httpBasicAuth',
  'httpHeaderAuth': 'httpHeaderAuth',
  'headerAuth': 'httpHeaderAuth',
  'jwtAuth': 'jwtAuth',
};

/**
 * HTTP Auth credential type union
 */
export type HttpAuthCredentialType = 'httpBasicAuth' | 'httpHeaderAuth' | 'jwtAuth';
