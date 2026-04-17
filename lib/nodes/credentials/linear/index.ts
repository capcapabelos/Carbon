// lib/nodes/credentials/linear/index.ts

export { LinearApi, linearApiCredentials } from './LinearApi.credentials';
export { LinearOAuth2Api, linearOAuth2ApiCredentials } from './LinearOAuth2Api.credentials';

import { LinearApi } from './LinearApi.credentials';
import { LinearOAuth2Api } from './LinearOAuth2Api.credentials';
import type { ICredentialType } from '../types';

export const linearCredentials: ICredentialType[] = [
  new LinearApi(),
  new LinearOAuth2Api(),
];

export const linearAuthValueMap: Record<string, string> = {
  apiToken: 'linearApi',
  oAuth2: 'linearOAuth2Api',
};

export type LinearCredentialType = 'linearApi' | 'linearOAuth2Api';
