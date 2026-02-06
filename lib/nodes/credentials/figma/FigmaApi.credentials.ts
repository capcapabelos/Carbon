// lib/nodes/credentials/figma/FigmaApi.credentials.ts
import type { ICredentialType } from '../types';

export class FigmaApi implements ICredentialType {
  name = 'figmaApi' as const;
  displayName = 'Figma API';
  documentationUrl = 'figma';
  properties = [
    {
      displayName: 'Access Token',
      name: 'accessToken',
      type: 'string' as const,
      typeOptions: { password: true },
      default: '',
    },
  ];
}

export const figmaApiCredentials = new FigmaApi();