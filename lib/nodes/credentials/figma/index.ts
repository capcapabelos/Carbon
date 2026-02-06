// lib/nodes/credentials/figma/index.ts
export { FigmaApi, figmaApiCredentials } from './FigmaApi.credentials';

export const figmaCredentials = [
  'figmaApi',
] as const;

export type FigmaCredentialType = typeof figmaCredentials[number];

export const figmaAuthValueMap = {
  accessToken: 'figmaApi',
} as const;