// lib/nodes/credentials/hbase/index.ts

export {
  ApacheHBase,
  apacheHBaseCredentials,
  apacheHBaseCredentialsProperties,
  HBASE_JDBC_URL_PREFIX,
  HBASE_JDBC_DRIVER_CLASS,
} from './ApacheHBase.credentials';

import type { ICredentialType } from '../types';
import { ApacheHBase } from './ApacheHBase.credentials';

export type HBaseCredentialType = 'hbase';

export const hbaseAllCredentials: ICredentialType[] = [new ApacheHBase()];

export const hbaseAuthValueMap: Record<string, string> = {
  hbase: 'hbase',
};
