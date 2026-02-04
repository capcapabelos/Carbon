// lib/nodes/credentials/mysql/MySql.credentials.ts

import type { ICredentialType, INodeProperties } from '../types';

export const mySqlCredentialsProperties: INodeProperties[] = [
  {
    displayName: 'Host',
    name: 'host',
    type: 'string',
    default: 'localhost',
    required: true,
    description: 'The hostname or IP address of the MySQL server',
  },
  {
    displayName: 'Database',
    name: 'database',
    type: 'string',
    default: '',
    required: true,
    description: 'The name of the database to connect to',
  },
  {
    displayName: 'User',
    name: 'user',
    type: 'string',
    default: '',
    required: true,
    description: 'The MySQL user to authenticate as',
  },
  {
    displayName: 'Password',
    name: 'password',
    type: 'string',
    typeOptions: { password: true },
    default: '',
    required: true,
    description: 'The password of the MySQL user',
  },
  {
    displayName: 'Port',
    name: 'port',
    type: 'number',
    default: 3306,
    description: 'The port number of the MySQL server',
  },
  {
    displayName: 'Connect Timeout',
    name: 'connectTimeout',
    type: 'number',
    default: 10000,
    description: 'The milliseconds before a timeout occurs during the initial connection',
  },
  // ========== SSL Toggle ==========
  {
    displayName: 'SSL',
    name: 'ssl',
    type: 'boolean',
    default: false,
    description: 'Whether to use SSL for the connection',
  },
  {
    displayName: 'CA Certificate',
    name: 'caCertificate',
    type: 'string',
    typeOptions: { password: true },
    default: '',
    displayOptions: {
      show: {
        ssl: [true],
      },
    },
    description: 'SSL CA Certificate to use',
  },
  {
    displayName: 'Client Private Key',
    name: 'clientPrivateKey',
    type: 'string',
    typeOptions: { password: true },
    default: '',
    displayOptions: {
      show: {
        ssl: [true],
      },
    },
    description: 'SSL Client Private Key to use',
  },
  {
    displayName: 'Client Certificate',
    name: 'clientCertificate',
    type: 'string',
    typeOptions: { password: true },
    default: '',
    displayOptions: {
      show: {
        ssl: [true],
      },
    },
    description: 'SSL Client Certificate to use',
  },
  // ========== SSH Tunnel Toggle ==========
  {
    displayName: 'SSH Tunnel',
    name: 'sshTunnel',
    type: 'boolean',
    default: false,
    description: 'Whether to use an SSH tunnel for the connection',
  },
  {
    displayName: 'SSH Host',
    name: 'sshHost',
    type: 'string',
    default: '',
    displayOptions: {
      show: {
        sshTunnel: [true],
      },
    },
    description: 'The SSH server hostname',
  },
  {
    displayName: 'SSH Port',
    name: 'sshPort',
    type: 'number',
    default: 22,
    displayOptions: {
      show: {
        sshTunnel: [true],
      },
    },
    description: 'The SSH server port',
  },
  {
    displayName: 'SSH User',
    name: 'sshUser',
    type: 'string',
    default: '',
    displayOptions: {
      show: {
        sshTunnel: [true],
      },
    },
    description: 'The SSH username',
  },
  {
    displayName: 'SSH Authenticate With',
    name: 'sshAuthenticateWith',
    type: 'options',
    options: [
      { name: 'Password', value: 'password' },
      { name: 'Private Key', value: 'privateKey' },
    ],
    default: 'password',
    displayOptions: {
      show: {
        sshTunnel: [true],
      },
    },
    description: 'The SSH authentication method',
  },
  {
    displayName: 'SSH Password',
    name: 'sshPassword',
    type: 'string',
    typeOptions: { password: true },
    default: '',
    displayOptions: {
      show: {
        sshTunnel: [true],
        sshAuthenticateWith: ['password'],
      },
    },
    description: 'The SSH password',
  },
  {
    displayName: 'SSH Private Key',
    name: 'sshPrivateKey',
    type: 'string',
    typeOptions: { password: true },
    default: '',
    displayOptions: {
      show: {
        sshTunnel: [true],
        sshAuthenticateWith: ['privateKey'],
      },
    },
    description: 'The SSH private key',
  },
  {
    displayName: 'SSH Passphrase',
    name: 'sshPassphrase',
    type: 'string',
    typeOptions: { password: true },
    default: '',
    displayOptions: {
      show: {
        sshTunnel: [true],
        sshAuthenticateWith: ['privateKey'],
      },
    },
    description: 'The passphrase for the SSH private key',
  },
];

export class MySql implements ICredentialType {
  name = 'mySql';
  displayName = 'MySQL';
  documentationUrl = 'https://docs.n8n.io/integrations/builtin/credentials/mysql/';
  authValue = 'mySql';
  properties: INodeProperties[] = mySqlCredentialsProperties;
}

export const mySqlCredentials = mySqlCredentialsProperties;