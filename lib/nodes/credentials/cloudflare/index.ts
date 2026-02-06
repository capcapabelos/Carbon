// lib/nodes/credentials/cloudflare/index.ts
export { CloudflareApi, cloudflareApiCredentials } from './CloudflareApi.credentials';

export const cloudflareCredentials = [
  'cloudflareApi',
] as const;

export type CloudflareCredentialType = typeof cloudflareCredentials[number];

export const cloudflareAuthValueMap = {
  apiToken: 'cloudflareApi',
} as const;