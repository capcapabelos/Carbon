// lib/nodes/credentials/copper/index.ts
export { CopperApi, copperApiCredentials } from './CopperApi.credentials';

export const copperCredentials = ['copperApi'] as const;
export type CopperCredentialType = typeof copperCredentials[number];
export const copperAuthValueMap = { apiKey: 'copperApi' } as const;
