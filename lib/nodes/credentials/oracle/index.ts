// lib/nodes/credentials/oracle/index.ts

export { OracleDBApi, oracleDBApiCredentials } from './OracleDBApi.credentials';

export const oracleCredentials = [
  'oracleDBApi',
] as const;

export type OracleCredentialType = typeof oracleCredentials[number];

export const oracleAuthValueMap = {
  oracleDBApi: 'oracleDBApi',
} as const;
