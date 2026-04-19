// lib/nodes/credentials/postgres/Postgres.credentials.ts
// Credenciales para Postgres

import type { ICredentialType, INodeProperties } from '@/lib/canvas/types/index';

/**
 * Postgres Credentials
 */
export class PostgresCredentials implements ICredentialType {
  name = 'postgres';
  displayName = 'PostgreSQL';
  documentationUrl = 'postgres';
  
  // 🔥 authValue para indexación
  authValue = 'postgres';

  properties: INodeProperties[] = [
    {
      displayName: 'Host',
      name: 'host',
      type: 'string',
      default: 'localhost',
      placeholder: 'localhost',
      description: 'The host of the Postgres database',
    },
    {
      displayName: 'Database',
      name: 'database',
      type: 'string',
      default: 'postgres',
      placeholder: 'postgres',
      description: 'The name of the database',
    },
    {
      displayName: 'User',
      name: 'user',
      type: 'string',
      default: 'postgres',
      placeholder: 'postgres',
    },
    {
      displayName: 'Password',
      name: 'password',
      type: 'string',
      typeOptions: {
        password: true,
      },
      default: '',
    },
    {
      displayName: 'Port',
      name: 'port',
      type: 'number',
      default: 5432,
    },
    {
      displayName: 'SSL',
      name: 'ssl',
      type: 'options',
      options: [
        { name: 'Disable', value: 'disable' },
        { name: 'Allow', value: 'allow' },
        { name: 'Require', value: 'require' },
      ],
      default: 'disable',
      description: 'SSL mode for the connection',
    },
  ];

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
