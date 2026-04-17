// lib/nodes/credentials/microsoft-teams/index.ts

export { MicrosoftTeamsOAuth2Api, microsoftTeamsOAuth2ApiCredentials } from './MicrosoftTeamsOAuth2Api.credentials';

import { MicrosoftTeamsOAuth2Api } from './MicrosoftTeamsOAuth2Api.credentials';
import type { ICredentialType } from '../types';

export const microsoftTeamsCredentials: ICredentialType[] = [
  new MicrosoftTeamsOAuth2Api(),
];

export const microsoftTeamsAuthValueMap: Record<string, string> = {
  oAuth2: 'microsoftTeamsOAuth2Api',
};

export type MicrosoftTeamsCredentialType = 'microsoftTeamsOAuth2Api';
