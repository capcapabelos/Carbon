// lib/nodes/credentials/n8n/index.ts

export { N8nApi, n8nApiCredentials } from './N8nApi.credentials';

import { N8nApi } from './N8nApi.credentials';
import type { ICredentialType } from '../types';

export const n8nCredentials: ICredentialType[] = [
  new N8nApi(),
];

export const n8nAuthValueMap: Record<string, string> = {
  apiKey: 'n8nApi',
};

export type N8nCredentialType = 'n8nApi';
