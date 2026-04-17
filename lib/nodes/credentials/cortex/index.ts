// lib/nodes/credentials/cortex/index.ts

export { CortexApi, cortexApiCredentials } from './CortexApi.credentials';

import { CortexApi } from './CortexApi.credentials';
import type { ICredentialType } from '../types';

export const cortexCredentials: ICredentialType[] = [
  new CortexApi(),
];

export const cortexAuthValueMap: Record<string, string> = {
  apiKey: 'cortexApi',
};

export type CortexCredentialType = 'cortexApi';
