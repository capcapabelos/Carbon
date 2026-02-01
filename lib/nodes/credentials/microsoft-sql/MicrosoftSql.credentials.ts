// lib/nodes/credentials/microsoft-sql/MicrosoftSql.credentials.ts

import type { ICredentialType, INodeProperties, ICredentialTestRequest } from '../types';

export class MicrosoftSqlCredentials implements ICredentialType {
  name = 'microsoftSql';
  displayName = 'Microsoft SQL';
  documentationUrl = 'https://docs.n8n.io/integrations/builtin/credentials/microsoftsql/';
  
  // Para el sistema de tabs
  authValue = 'sqlAuth';

  properties: INodeProperties[] = [
    {
      displayName: 'Server',
      name: 'server',
      type: 'string',
      default: 'localhost',
      required: true,
      description: 'The hostname or IP address of the SQL Server',
    },
    {
      displayName: 'Database',
      name: 'database',
      type: 'string',
      default: 'master',
      required: true,
      description: 'The name of the database to connect to',
    },
    {
      displayName: 'User',
      name: 'user',
      type: 'string',
      default: 'sa',
      required: true,
      description: 'The username for authentication',
    },
    {
      displayName: 'Password',
      name: 'password',
      type: 'string',
      typeOptions: {
        password: true,
      },
      default: '',
      required: true,
      description: 'The password for authentication',
    },
    {
      displayName: 'Port',
      name: 'port',
      type: 'number',
      default: 1433,
      description: 'The port number of the SQL Server (default: 1433)',
    },
    {
      displayName: 'Domain',
      name: 'domain',
      type: 'string',
      default: '',
      description: 'The Windows domain for authentication (optional)',
    },
    {
      displayName: 'TLS',
      name: 'tls',
      type: 'boolean',
      default: true,
      description: 'Whether to use TLS for the connection',
    },
    {
      displayName: 'Ignore SSL Issues (Insecure)',
      name: 'allowUnauthorizedCerts',
      type: 'boolean',
      default: false,
      description: 'Whether to connect even if SSL certificate validation is not possible',
    },
    {
      displayName: 'Connect Timeout',
      name: 'connectTimeout',
      type: 'number',
      default: 15000,
      description: 'Connection timeout in milliseconds',
    },
    {
      displayName: 'Request Timeout',
      name: 'requestTimeout',
      type: 'number',
      default: 15000,
      description: 'Request timeout in milliseconds',
    },
    {
      displayName: 'TDS Version',
      name: 'tdsVersion',
      type: 'options',
      options: [
        {
          name: '7_4 (SQL Server 2012 ~ 2019)',
          value: '7_4',
        },
        {
          name: '7_3_B (SQL Server 2008R2)',
          value: '7_3_B',
        },
        {
          name: '7_3_A (SQL Server 2008)',
          value: '7_3_A',
        },
        {
          name: '7_2 (SQL Server 2005)',
          value: '7_2',
        },
        {
          name: '7_1 (SQL Server 2000)',
          value: '7_1',
        },
      ],
      default: '7_4',
      description: 'The version of TDS to use. If server doesn\'t support specified version, negotiated version is used instead.',
    },
  ];

  // Nota: El test de conexión se implementa en el backend usando mssql package
  // test: ICredentialTestRequest = { ... };
}

export const microsoftSqlCredentials = new MicrosoftSqlCredentials();