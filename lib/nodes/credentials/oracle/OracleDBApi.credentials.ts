// lib/nodes/credentials/oracle/OracleDBApi.credentials.ts

import type { ICredentialType, INodeProperties } from '@/lib/ai/tools/n8n/types';

export class OracleDBApi implements ICredentialType {
  name = 'oracleDBApi';
  displayName = 'Oracle Database';
  documentationUrl = 'https://docs.oracle.com/en/cloud/paas/autonomous-database/';
  authValue = 'oracleDBApi';
  
  properties: INodeProperties[] = [
    {
      displayName: 'Host',
      name: 'host',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'adb.us-phoenix-1.oraclecloud.com',
    },
    {
      displayName: 'Puerto',
      name: 'port',
      type: 'number',
      default: 1522,
      required: true,
      placeholder: '1522',
    },
    {
      displayName: 'Service Name',
      name: 'serviceName',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'g2642b07964db24_midb_medium',
    },
    {
      displayName: 'Usuario',
      name: 'user',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'ADMIN',
    },
    {
      displayName: 'Contraseña',
      name: 'password',
      type: 'string',
      typeOptions: { password: true },
      default: '',
      required: true,
    },
  ];
}

export const oracleDBApiCredentials = new OracleDBApi();