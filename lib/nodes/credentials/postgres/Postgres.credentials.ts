// lib/nodes/credentials/postgres/Postgres.credentials.ts
// Credenciales para Postgres

import type { ICredentialType, INodeProperties } from '@/lib/canvas/types/index';

/**
 * Postgres Credentials
 *
 * Enriquecida en Fase 19.6 — paridad con `buildConnectionConfig` del schema
 * layer (Fase 19.1) + executor (Fase 19.4):
 *   · `connectionString` URI (`postgresql://user:pass@host:5432/db`) takes
 *     precedence sobre structured fields cuando se provee — paridad Oracle.
 *   · 5 SSL modes (disable/allow/require/verify-ca/verify-full) — vs antes
 *     que sólo exponía 3.
 *   · `sslcert`/`sslkey`/`sslrootcert` paths para mTLS — sólo visibles cuando
 *     SSL mode los requiere (`require`/`verify-ca`/`verify-full`).
 *   · `allowUnauthorizedCerts` para self-signed dev/test.
 *   · `connectTimeout` (ms) — propagado a `connectionTimeoutMillis`.
 */
export const postgresCredentialsProperties: INodeProperties[] = [
  {
    displayName: 'Connection String',
    name: 'connectionString',
    type: 'string',
    default: '',
    placeholder: 'postgresql://user:pass@host:5432/db',
    description: 'URI variant. Si presente, takes precedence sobre host/port/database/user/password.',
    typeOptions: {
      rows: 2,
    },
  },
  // ========== Structured connection (fallback cuando connectionString vacío) ==========
  {
    displayName: 'Host',
    name: 'host',
    type: 'string',
    default: 'localhost',
    placeholder: 'localhost',
    description: 'Hostname o IP del servidor PostgreSQL. Sólo usado si Connection String está vacío.',
  },
  {
    displayName: 'Port',
    name: 'port',
    type: 'number',
    default: 5432,
    description: 'Puerto del servidor PostgreSQL (default 5432)',
  },
  {
    displayName: 'Database',
    name: 'database',
    type: 'string',
    default: 'postgres',
    placeholder: 'postgres',
    description: 'Nombre de la base de datos',
  },
  {
    displayName: 'User',
    name: 'user',
    type: 'string',
    default: 'postgres',
    placeholder: 'postgres',
    description: 'El usuario de la base de datos',
  },
  {
    displayName: 'Password',
    name: 'password',
    type: 'string',
    typeOptions: {
      password: true,
    },
    default: '',
    description: 'Contraseña del usuario (puede ser vacío para trust authentication)',
  },
  // ========== SSL / TLS ==========
  {
    displayName: 'SSL',
    name: 'ssl',
    type: 'options',
    options: [
      { name: 'Disable', value: 'disable' },
      { name: 'Allow', value: 'allow' },
      { name: 'Require', value: 'require' },
      { name: 'Verify CA', value: 'verify-ca' },
      { name: 'Verify Full', value: 'verify-full' },
    ],
    default: 'disable',
    description: 'Modo SSL. `verify-ca` y `verify-full` requieren `SSL Root CA`.',
  },
  {
    displayName: 'SSL Client Cert',
    name: 'sslcert',
    type: 'string',
    default: '',
    placeholder: '/path/to/client-cert.pem',
    description: 'Path al certificado del cliente (mTLS). Opcional.',
    displayOptions: {
      show: {
        ssl: ['require', 'verify-ca', 'verify-full'],
      },
    },
  },
  {
    displayName: 'SSL Client Key',
    name: 'sslkey',
    type: 'string',
    default: '',
    placeholder: '/path/to/client-key.pem',
    description: 'Path a la clave privada del cliente (mTLS). Opcional.',
    displayOptions: {
      show: {
        ssl: ['require', 'verify-ca', 'verify-full'],
      },
    },
  },
  {
    displayName: 'SSL Root CA',
    name: 'sslrootcert',
    type: 'string',
    default: '',
    placeholder: '/path/to/root-ca.pem',
    description: 'Path al CA cert. Requerido para `verify-ca` y `verify-full`.',
    displayOptions: {
      show: {
        ssl: ['verify-ca', 'verify-full'],
      },
    },
  },
  {
    displayName: 'Allow Unauthorized Certs',
    name: 'allowUnauthorizedCerts',
    type: 'boolean',
    default: false,
    description: 'Skip cert verification (self-signed dev/test). NO usar en producción.',
    displayOptions: {
      show: {
        ssl: ['allow', 'require', 'verify-ca', 'verify-full'],
      },
    },
  },
  // ========== Connection tuning ==========
  {
    displayName: 'Connect Timeout (ms)',
    name: 'connectTimeout',
    type: 'number',
    default: 15000,
    description: 'Timeout de conexión en milisegundos (default 15000)',
  },
];

/**
 * Postgres Credentials
 */
export class PostgresCredentials implements ICredentialType {
  name = 'postgres';
  displayName = 'PostgreSQL';
  documentationUrl = 'postgres';

  // 🔥 authValue para indexación
  authValue = 'postgres';

  properties: INodeProperties[] = postgresCredentialsProperties;

  // Test request
  test = {
    request: {
      method: 'POST',
      url: '/test-connection',
      body: {
        type: 'postgres',
      },
    },
  };
}

// Exportar instancia y tipo
export const postgresCredentials = new PostgresCredentials();
export default postgresCredentials;
