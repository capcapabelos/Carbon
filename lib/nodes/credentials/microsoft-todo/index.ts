// lib/nodes/credentials/microsoft-todo/index.ts

export { MicrosoftToDoOAuth2Api, microsoftToDoOAuth2ApiCredentials } from './MicrosoftToDoOAuth2Api.credentials';

import { MicrosoftToDoOAuth2Api } from './MicrosoftToDoOAuth2Api.credentials';
import type { ICredentialType } from '../types';

export const microsoftToDoCredentials: ICredentialType[] = [
  new MicrosoftToDoOAuth2Api(),
];

export const microsoftToDoAuthValueMap: Record<string, string> = {
  oAuth2: 'microsoftToDoOAuth2Api',
};

export type MicrosoftToDoCredentialType = 'microsoftToDoOAuth2Api';
