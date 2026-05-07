// lib/nodes/credentials/affinity/index.ts
export { AffinityApi, affinityApiCredentials } from './AffinityApi.credentials';

export const affinityCredentials = ['affinityApi'] as const;
export type AffinityCredentialType = typeof affinityCredentials[number];
export const affinityAuthValueMap = { apiKey: 'affinityApi' } as const;
