// lib/nodes/credentials/oracle/OracleDBApi.credentials.ts

import type { ICredentialType, INodeProperties } from '@/lib/ai/tools/n8n/types';

export class OracleDBApi implements ICredentialType {
  name = 'oracleDBApi';
  displayName = 'Oracle Database';
  documentationUrl = 'https://docs.oracle.com/en/cloud/paas/autonomous-database/';
  authValue = 'oracleDBApi';
  
  properties: INodeProperties[] = [
    {
      displayName: 'Connection String',
      name: 'connectionString',
      type: 'string',
      default: '',
      required: true,
      placeholder: '(description= (retry_count=20)...)',
      description: 'Copia el Connection String (TLS) desde tu consola de Oracle Cloud → Database Connection',
      typeOptions: {
        rows: 3,
      },
    },
    {
      displayName: 'User',
      name: 'user',
      type: 'string',
      default: 'ADMIN',
      required: true,
      placeholder: 'ADMIN',
      description: 'Usuario de la base de datos (ADMIN para Oracle Cloud)',
    },
    {
      displayName: 'Password',
      name: 'password',
      type: 'string',
      typeOptions: { password: true },
      default: '',
      required: true,
      description: 'Contraseña de la base de datos',
    },
  ];
}

export const oracleDBApiCredentials = new OracleDBApi();