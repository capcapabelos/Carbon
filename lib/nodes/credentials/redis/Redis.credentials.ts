// lib/nodes/credentials/redis/Redis.credentials.ts
// Credenciales de Redis

import type { ICredentialType, INodeProperties } from '../types';

/**
 * Propiedades de las credenciales Redis
 */
export const redisCredentialsProperties: INodeProperties[] = [
  {
    displayName: 'Password',
    name: 'password',
    type: 'string',
    typeOptions: {
      password: true,
    },
    default: '',
    description: 'Redis password (if required)',
  },
  {
    displayName: 'User',
    name: 'user',
    type: 'string',
    default: '',
    hint: 'Leave blank for password-only auth',
    description: 'Redis username (Redis 6.0+ ACL)',
  },
  {
    displayName: 'Host',
    name: 'host',
    type: 'string',
    default: 'localhost',
    placeholder: 'e.g. localhost or redis.example.com',
    description: 'Redis server hostname or IP address',
  },
  {
    displayName: 'Port',
    name: 'port',
    type: 'number',
    default: 6379,
    description: 'Redis server port',
  },
  {
    displayName: 'Database Number',
    name: 'database',
    type: 'number',
    default: 0,
    description: 'Redis database index (0-15)',
  },
  {
    displayName: 'SSL',
    name: 'ssl',
    type: 'boolean',
    default: false,
    description: 'Whether to use SSL/TLS connection',
  },
  {
    displayName: 'Disable TLS Verification (insecure)',
    name: 'disableTlsVerification',
    type: 'boolean',
    displayOptions: {
      show: {
        ssl: [true],
      },
    },
    default: false,
    description: 'Whether to disable TLS certificate verification. Enable this to use self-signed certificates. WARNING: This makes the connection less secure.',
  },
];

/**
 * Clase de credenciales Redis
 */
export class Redis implements ICredentialType {
  name = 'redis';
  displayName = 'Redis';
  documentationUrl = 'https://docs.n8n.io/integrations/builtin/credentials/redis/';
  properties: INodeProperties[] = redisCredentialsProperties;
  
  // Auth value para el mapeo
  authValue = 'redis';
}

/**
 * Instancia exportable de las credenciales
 */
export const redisCredentials = new Redis();

export default Redis;