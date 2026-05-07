// lib/nodes/credentials/agileCrm/index.ts
export { AgileCrmApi, agileCrmApiCredentials } from './AgileCrmApi.credentials';

export const agileCrmCredentials = ['agileCrmApi'] as const;
export type AgileCrmCredentialType = typeof agileCrmCredentials[number];
export const agileCrmAuthValueMap = { apiKey: 'agileCrmApi' } as const;
