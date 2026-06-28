// lib/nodes/credentials/snowflake/index.ts

export {
  Snowflake,
  snowflakeCredentials,
  snowflakeCredentialsProperties,
} from './Snowflake.credentials';

import type { ICredentialType } from '../types';
import { Snowflake } from './Snowflake.credentials';

export type SnowflakeCredentialType = 'snowflake';

export const snowflakeAllCredentials: ICredentialType[] = [new Snowflake()];

export const snowflakeAuthValueMap: Record<string, string> = {
  snowflake: 'snowflake',
};
