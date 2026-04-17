// lib/nodes/credentials/onedrive/index.ts

export { MicrosoftOneDriveOAuth2Api, microsoftOneDriveOAuth2ApiCredentials } from './MicrosoftOneDriveOAuth2Api.credentials';

import { MicrosoftOneDriveOAuth2Api } from './MicrosoftOneDriveOAuth2Api.credentials';
import type { ICredentialType } from '../types';

export const onedriveCredentials: ICredentialType[] = [
  new MicrosoftOneDriveOAuth2Api(),
];

export const onedriveAuthValueMap: Record<string, string> = {
  oAuth2: 'microsoftOneDriveOAuth2Api',
};

export type OneDriveCredentialType = 'microsoftOneDriveOAuth2Api';
