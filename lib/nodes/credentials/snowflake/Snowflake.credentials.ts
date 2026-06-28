// lib/nodes/credentials/snowflake/Snowflake.credentials.ts
// Snowflake — data warehouse connection (snowflake-sdk).

import type { ICredentialType, INodeProperties } from '@/lib/canvas/types/index';

export const snowflakeCredentialsProperties: INodeProperties[] = [
  // ── Card: Connection properties ──
  {
    displayName: 'Account Identifier',
    name: 'account',
    type: 'string',
    default: '',
    required: true,
    placeholder: 'orgname-account_name',
    section: 'Connection properties',
    description: 'Your Snowflake account identifier (e.g. orgname-account_name or xy12345.us-east-1).',
  },

  // ── Card: Credentials (auth method picker — fields swap per method) ──
  {
    displayName: 'Authentication',
    name: 'authMethod',
    type: 'options',
    section: 'Credentials',
    options: [
      { name: 'Username/Password', value: 'basic' },
      // Not implemented yet — rendered greyed-out.
      { name: 'External OAuth', value: 'oauth', disabled: true },
      { name: 'Programmatic access token', value: 'pat' },
      { name: 'Key pair', value: 'keypair' },
    ],
    default: 'basic',
    description: 'The authentication method used to connect to Snowflake.',
  },
  {
    displayName: 'PAT notice',
    name: '_patNotice',
    type: 'notice',
    default: '',
    section: 'Credentials',
    displayOptions: { show: { authMethod: ['pat'] } },
    description: 'Read the [official Snowflake documentation](https://docs.snowflake.com/en/user-guide/programmatic-access-tokens) for information about programmatic access tokens.',
  },
  {
    displayName: 'Key pair notice',
    name: '_keypairNotice',
    type: 'notice',
    default: '',
    section: 'Credentials',
    displayOptions: { show: { authMethod: ['keypair'] } },
    description: 'Read the [official Snowflake documentation](https://docs.snowflake.com/en/user-guide/key-pair-auth) for information about key pair authentication.',
  },
  {
    displayName: 'Username',
    name: 'username',
    type: 'string',
    default: '',
    section: 'Credentials',
    displayOptions: { show: { authMethod: ['basic', 'pat', 'keypair'] } },
    description: 'The Snowflake user to authenticate as.',
  },
  {
    displayName: 'Password',
    name: 'password',
    type: 'string',
    typeOptions: { password: true },
    default: '',
    required: true,
    section: 'Credentials',
    tag: 'SNOWFLAKE_BASIC_AUTH_PASSWORD',
    displayOptions: { show: { authMethod: ['basic'] } },
    description: 'The password for the Snowflake user.',
  },
  {
    displayName: 'Programmatic Access Token',
    name: 'pat',
    type: 'string',
    typeOptions: { password: true, rows: 4 },
    default: '',
    required: true,
    section: 'Credentials',
    tag: 'SNOWFLAKE_PAT_AUTH_TOKEN',
    displayOptions: { show: { authMethod: ['pat'] } },
    description: 'A Snowflake programmatic access token (PAT) for the user.',
  },
  {
    displayName: 'Private Key',
    name: 'privateKey',
    type: 'string',
    typeOptions: { password: true, rows: 4 },
    default: '',
    required: true,
    section: 'Credentials',
    tag: 'SNOWFLAKE_RSA_AUTH_PRIVATE_KEY',
    displayOptions: { show: { authMethod: ['keypair'] } },
    description: 'PEM-encoded private key for key-pair authentication.',
  },

  // ── Card: Database ──
  {
    displayName: 'Database',
    name: 'database',
    type: 'string',
    default: '',
    section: 'Database',
    description: 'The default database to use once connected.',
  },
];

export class Snowflake implements ICredentialType {
  name = 'snowflake';
  displayName = 'Snowflake';
  documentationUrl = 'https://docs.snowflake.com/en/user-guide/admin-account-identifier';
  authValue = 'snowflake';
  properties: INodeProperties[] = snowflakeCredentialsProperties;
}

export const snowflakeCredentials = new Snowflake();
