// lib/nodes/credentials/mysql/index.ts

export { MySql, mySqlCredentials } from './MySql.credentials';

export const mysqlCredentials = [
  { name: 'mySql', displayName: 'MySQL' },
];

export const mysqlAuthValueMap: Record<string, string> = {
  mySql: 'mySql',
};

export type MySqlCredentialType = 'mySql';
