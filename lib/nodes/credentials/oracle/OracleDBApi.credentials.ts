// lib/nodes/credentials/oracle/OracleDBApi.credentials.ts

import type { ICredentialType, INodeProperties } from '@/lib/canvas/types/index';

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
      description: 'Oracle Cloud → Tu DB → Database Connection → Copia el connection string "_medium"',
      typeOptions: {
        rows: 3,
      },
    },
    {
      displayName: 'Usuario',
      name: 'user',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'ADMIN',
      description: 'El usuario de tu base de datos (normalmente ADMIN)',
    },
    {
      displayName: 'Contraseña',
      name: 'password',
      type: 'string',
      typeOptions: { password: true },
      default: '',
      required: true,
      placeholder: '',
      description: 'La contraseña que elegiste al crear la base de datos (no la de tu cuenta Oracle Cloud)',
    },
  ];
}

export const oracleDBApiCredentials = new OracleDBApi();
