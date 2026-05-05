// lib/nodes/credentials/salesmate/index.ts
export { SalesmateApi, salesmateApiCredentials } from './SalesmateApi.credentials';

export const salesmateCredentials = ['salesmateApi'] as const;
export type SalesmateCredentialType = typeof salesmateCredentials[number];
export const salesmateAuthValueMap = { apiKey: 'salesmateApi' } as const;
