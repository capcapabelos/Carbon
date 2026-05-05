// lib/nodes/credentials/freshdesk/index.ts
export { FreshdeskApi, freshdeskApiCredentials } from './FreshdeskApi.credentials';

export const freshdeskCredentials = ['freshdeskApi'] as const;
export type FreshdeskCredentialType = typeof freshdeskCredentials[number];
export const freshdeskAuthValueMap = { apiKey: 'freshdeskApi' } as const;
