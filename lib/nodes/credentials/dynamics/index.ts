// lib/nodes/credentials/dynamics/index.ts

export { MicrosoftDynamicsOAuth2Api, microsoftDynamicsOAuth2ApiCredentials } from './MicrosoftDynamicsOAuth2Api.credentials';

import { MicrosoftDynamicsOAuth2Api } from './MicrosoftDynamicsOAuth2Api.credentials';
import type { ICredentialType } from '../types';

export const dynamicsCredentials: ICredentialType[] = [
  new MicrosoftDynamicsOAuth2Api(),
];

export const dynamicsAuthValueMap: Record<string, string> = {
  oAuth2: 'microsoftDynamicsOAuth2Api',
};

export type DynamicsCredentialType = 'microsoftDynamicsOAuth2Api';
