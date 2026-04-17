// lib/nodes/credentials/redis/index.ts
// Punto de entrada de credenciales Redis

import type { ICredentialType } from '../types';

export { 
  Redis, 
  redisCredentials,
  redisCredentialsProperties,
} from './Redis.credentials';

import { redisCredentials } from './Redis.credentials';

/**
 * Tipo de credenciales Redis disponibles
 */
export type RedisCredentialType = 'redis';

/**
 * Array con todas las credenciales de Redis
 */
export const allRedisCredentials: ICredentialType[] = [
  redisCredentials,
];

/**
 * Mapeo de valor de autenticación a nombre de credencial
 * Redis solo tiene un tipo de credencial
 */
export const redisAuthValueMap: Record<string, string> = {
  redis: 'redis',
};

export default allRedisCredentials;
