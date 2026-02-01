// lib/nodes/credentials/onedrive/MicrosoftOneDriveOAuth2Api.credentials.ts

import type { ICredentialType, INodeProperties } from '../types';

export class MicrosoftOneDriveOAuth2Api implements ICredentialType {
  name = 'microsoftOneDriveOAuth2Api';
  displayName = 'Microsoft Drive OAuth2 API';
  documentationUrl = 'https://docs.n8n.io/integrations/builtin/credentials/microsoft/';
  
  extends = ['microsoftOAuth2Api'];

  // Para el sistema de tabs
  authValue = 'oAuth2';

  properties: INodeProperties[] = [
    {
      displayName: 'Scope',
      name: 'scope',
      type: 'hidden',
      default: 'openid offline_access Files.ReadWrite.All',
    },
  ];
}

export const microsoftOneDriveOAuth2ApiCredentials = new MicrosoftOneDriveOAuth2Api();