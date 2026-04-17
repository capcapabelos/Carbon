// lib/nodes/credentials/microsoft/index.ts

export { MicrosoftOAuth2Api, microsoftOAuth2ApiCredentials } from './MicrosoftOAuth2Api.credentials';

import { MicrosoftOAuth2Api } from './MicrosoftOAuth2Api.credentials';
import type { ICredentialType } from '../types';

export const microsoftCredentials: ICredentialType[] = [
  new MicrosoftOAuth2Api(),
];

export const microsoftAuthValueMap: Record<string, string> = {
  oAuth2: 'microsoftOAuth2Api',
};

export type MicrosoftCredentialType = 'microsoftOAuth2Api';
