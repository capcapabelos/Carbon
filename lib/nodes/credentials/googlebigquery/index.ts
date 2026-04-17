// lib/nodes/credentials/googlebigquery/index.ts

export { GoogleBigQueryOAuth2Api, googleBigQueryOAuth2ApiCredentials } from './GoogleBigQueryOAuth2Api.credentials';

import { GoogleBigQueryOAuth2Api } from './GoogleBigQueryOAuth2Api.credentials';
import type { ICredentialType } from '../types';

export const googleBigQueryCredentials: ICredentialType[] = [
  new GoogleBigQueryOAuth2Api(),
];

export const googleBigQueryAuthValueMap: Record<string, string> = {
  oAuth2: 'googleBigQueryOAuth2Api',
};

export type GoogleBigQueryCredentialType = 'googleBigQueryOAuth2Api';
