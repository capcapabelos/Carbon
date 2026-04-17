// lib/nodes/credentials/microsoft-sql/index.ts

export { MicrosoftSqlCredentials, microsoftSqlCredentials } from './MicrosoftSql.credentials';

import { MicrosoftSqlCredentials } from './MicrosoftSql.credentials';
import type { ICredentialType } from '../types';

export const microsoftSqlAllCredentials: ICredentialType[] = [
  new MicrosoftSqlCredentials(),
];

export const microsoftSqlAuthValueMap: Record<string, string> = {
  sqlAuth: 'microsoftSql',
};

export type MicrosoftSqlCredentialType = 'microsoftSql';
