// lib/nodes/credentials/postgres/index.ts
// Exportaciones de credenciales Postgres

import { PostgresCredentials, postgresCredentials } from './Postgres.credentials';

// Re-exportar
export { PostgresCredentials, postgresCredentials };

// Tipos de credenciales disponibles
export const postgresCredentialTypes = ['postgres'] as const;

export type PostgresCredentialType = typeof postgresCredentialTypes[number];

// Auth value map
export const postgresAuthValueMap = {
  postgres: 'postgres',
} as const;

// Array de todas las credenciales de Postgres
export const postgresCredentialsArray = [postgresCredentials];
