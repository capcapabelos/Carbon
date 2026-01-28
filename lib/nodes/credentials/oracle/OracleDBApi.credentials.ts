// lib/nodes/credentials/oracle/OracleDBApi.credentials.ts

import type { ICredentialType, INodeProperties } from '@/lib/ai/tools/n8n/types';

export class OracleDBApi implements ICredentialType {
  name = 'oracleDBApi';
  displayName = 'Oracle Database';
  documentationUrl = 'https://docs.n8n.io/integrations/builtin/credentials/oracledb/';
  authValue = 'oracleDBApi';
  
  properties: INodeProperties[] = [
    {
      displayName: 'Connection String',
      name: 'connectionString',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'localhost:1521/ORCL',
      description: 'Oracle connection string (host:port/service or TNS name)',
    },
    {
      displayName: 'User',
      name: 'user',
      type: 'string',
      default: '',
      required: true,
      description: 'Database username',
    },
    {
      displayName: 'Password',
      name: 'password',
      type: 'string',
      typeOptions: { password: true },
      default: '',
      required: true,
      description: 'Database password',
    },
    {
      displayName: 'Privilege',
      name: 'privilege',
      type: 'options',
      options: [
        { name: 'Default', value: '' },
        { name: 'SYSDBA', value: 'SYSDBA' },
        { name: 'SYSOPER', value: 'SYSOPER' },
        { name: 'SYSASM', value: 'SYSASM' },
        { name: 'SYSBACKUP', value: 'SYSBACKUP' },
        { name: 'SYSDG', value: 'SYSDG' },
        { name: 'SYSKM', value: 'SYSKM' },
      ],
      default: '',
      description: 'Administrative privilege level',
    },
  ];
}

export const oracleDBApiCredentials = new OracleDBApi();