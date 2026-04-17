// lib/nodes/credentials/graphSecurity/index.ts

export { MicrosoftGraphSecurityOAuth2Api, microsoftGraphSecurityOAuth2ApiCredentials } from './MicrosoftGraphSecurityOAuth2Api.credentials';

import { MicrosoftGraphSecurityOAuth2Api } from './MicrosoftGraphSecurityOAuth2Api.credentials';
import type { ICredentialType } from '../types';

export const graphSecurityCredentials: ICredentialType[] = [
  new MicrosoftGraphSecurityOAuth2Api(),
];

export const graphSecurityAuthValueMap: Record<string, string> = {
  oAuth2: 'microsoftGraphSecurityOAuth2Api',
};

export type GraphSecurityCredentialType = 'microsoftGraphSecurityOAuth2Api';
