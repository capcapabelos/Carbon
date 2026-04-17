// lib/nodes/credentials/entra/index.ts

export { MicrosoftEntraOAuth2Api, microsoftEntraOAuth2ApiCredentials } from './MicrosoftEntraOAuth2Api.credentials';

import { MicrosoftEntraOAuth2Api } from './MicrosoftEntraOAuth2Api.credentials';
import type { ICredentialType } from '../types';

export const entraCredentials: ICredentialType[] = [
  new MicrosoftEntraOAuth2Api(),
];

export const entraAuthValueMap: Record<string, string> = {
  oAuth2: 'microsoftEntraOAuth2Api',
};

export type EntraCredentialType = 'microsoftEntraOAuth2Api';
