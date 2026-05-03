// lib/nodes/credentials/oracle/OracleDBApi.credentials.ts

import type { ICredentialType, INodeProperties } from '@/lib/canvas/types/index';

export const oracleDBApiCredentialsProperties: INodeProperties[] = [
  {
    displayName: 'Connection String',
    name: 'connectionString',
    type: 'string',
    default: '',
    placeholder: '(description= (retry_count=20)...) or tcps://host:1522/service',
    description: 'Oracle Cloud → Tu DB → Database Connection → "_medium". Si presente, takes precedence sobre host/port/serviceName/sid.',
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
  // ========== Structured connection (fallback cuando connectionString vacío) ==========
  {
    displayName: 'Host',
    name: 'host',
    type: 'string',
    default: '',
    placeholder: 'oracle.example.com',
    description: 'Hostname o IP del servidor Oracle. Sólo usado si Connection String está vacío.',
  },
  {
    displayName: 'Port',
    name: 'port',
    type: 'number',
    default: 1521,
    description: 'Puerto del listener Oracle (default 1521)',
  },
  {
    displayName: 'Service Name',
    name: 'serviceName',
    type: 'string',
    default: '',
    placeholder: 'orclpdb1',
    description: 'Service name (Oracle 12c+, ATP/ADW). Usar este O sid, no ambos.',
  },
  {
    displayName: 'SID',
    name: 'sid',
    type: 'string',
    default: '',
    placeholder: 'ORCL',
    description: 'SID legacy (Oracle 11g y anteriores). Usar este O serviceName, no ambos.',
  },
  // ========== TLS / mTLS (ATP/ADW) ==========
  {
    displayName: 'SSL',
    name: 'ssl',
    type: 'boolean',
    default: false,
    description: 'Indicador de TLS encryption (informativo — el connection string `tcps://` ya implica TLS)',
  },
  {
    displayName: 'Wallet Location',
    name: 'walletLocation',
    type: 'string',
    default: '',
    placeholder: '/path/to/wallet',
    description: 'Path al directorio del wallet Oracle (mTLS para Autonomous Database ATP/ADW)',
  },
  {
    displayName: 'Wallet Password',
    name: 'walletPassword',
    type: 'string',
    typeOptions: { password: true },
    default: '',
    placeholder: '',
    description: 'Password del wallet (mTLS para Autonomous Database ATP/ADW)',
  },
];

export class OracleDBApi implements ICredentialType {
  name = 'oracleDBApi';
  displayName = 'Oracle Database';
  documentationUrl = 'https://docs.oracle.com/en/cloud/paas/autonomous-database/';
  authValue = 'oracleDBApi';
  properties: INodeProperties[] = oracleDBApiCredentialsProperties;
}

export const oracleDBApiCredentials = new OracleDBApi();
