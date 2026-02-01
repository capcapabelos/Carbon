// lib/nodes/credentials/azure/MicrosoftAzureMonitorOAuth2Api.credentials.ts

import type { ICredentialType, INodeProperties } from '../types';

export class MicrosoftAzureMonitorOAuth2Api implements ICredentialType {
  name = 'microsoftAzureMonitorOAuth2Api';
  displayName = 'Microsoft Azure Monitor OAuth2 API';
  documentationUrl = 'https://docs.n8n.io/integrations/builtin/credentials/microsoft/';
  
  extends = ['microsoftOAuth2Api'];

  // Para el sistema de tabs
  authValue = 'oAuth2';

  properties: INodeProperties[] = [
    {
      displayName: 'Scope',
      name: 'scope',
      type: 'hidden',
      default: 'openid offline_access https://management.azure.com/.default',
    },
  ];
}

export const microsoftAzureMonitorOAuth2ApiCredentials = new MicrosoftAzureMonitorOAuth2Api();