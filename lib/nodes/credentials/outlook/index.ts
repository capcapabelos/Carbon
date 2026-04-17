// lib/nodes/credentials/outlook/index.ts

export { MicrosoftOutlookOAuth2Api, microsoftOutlookOAuth2ApiCredentials } from './MicrosoftOutlookOAuth2Api.credentials';

import { MicrosoftOutlookOAuth2Api } from './MicrosoftOutlookOAuth2Api.credentials';
import type { ICredentialType } from '../types';

export const outlookCredentials: ICredentialType[] = [
  new MicrosoftOutlookOAuth2Api(),
];

export const outlookAuthValueMap: Record<string, string> = {
  oAuth2: 'microsoftOutlookOAuth2Api',
};

export type OutlookCredentialType = 'microsoftOutlookOAuth2Api';
