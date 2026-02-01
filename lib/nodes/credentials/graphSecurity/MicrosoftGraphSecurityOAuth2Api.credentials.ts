// lib/nodes/credentials/graphSecurity/MicrosoftGraphSecurityOAuth2Api.credentials.ts

import type { ICredentialType, INodeProperties } from '../types';

export class MicrosoftGraphSecurityOAuth2Api implements ICredentialType {
  name = 'microsoftGraphSecurityOAuth2Api';
  displayName = 'Microsoft Graph Security OAuth2 API';
  documentationUrl = 'https://docs.n8n.io/integrations/builtin/credentials/microsoft/';
  
  extends = ['microsoftOAuth2Api'];

  // Para el sistema de tabs
  authValue = 'oAuth2';

  properties: INodeProperties[] = [
    {
      displayName: 'Scope',
      name: 'scope',
      type: 'hidden',
      default: 'SecurityEvents.ReadWrite.All offline_access',
    },
  ];
}

export const microsoftGraphSecurityOAuth2ApiCredentials = new MicrosoftGraphSecurityOAuth2Api();