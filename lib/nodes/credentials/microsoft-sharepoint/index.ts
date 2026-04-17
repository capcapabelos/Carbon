// lib/nodes/credentials/microsoft-sharepoint/index.ts

export { MicrosoftSharePointOAuth2Api, microsoftSharePointOAuth2ApiCredentials } from './MicrosoftSharePointOAuth2Api.credentials';

import { MicrosoftSharePointOAuth2Api } from './MicrosoftSharePointOAuth2Api.credentials';
import type { ICredentialType } from '../types';

export const microsoftSharePointCredentials: ICredentialType[] = [
  new MicrosoftSharePointOAuth2Api(),
];

export const microsoftSharePointAuthValueMap: Record<string, string> = {
  oAuth2: 'microsoftSharePointOAuth2Api',
};

export type MicrosoftSharePointCredentialType = 'microsoftSharePointOAuth2Api';
