// lib/nodes/credentials/excel/MicrosoftExcelOAuth2Api.credentials.ts

import type { ICredentialType, INodeProperties } from '../types';

const defaultScopes = ['openid', 'offline_access', 'Files.ReadWrite'];

export class MicrosoftExcelOAuth2Api implements ICredentialType {
  name = 'microsoftExcelOAuth2Api';
  displayName = 'Microsoft Excel OAuth2 API';
  documentationUrl = 'https://docs.n8n.io/integrations/builtin/credentials/microsoft/';
  
  extends = ['microsoftOAuth2Api'];

  // Para el sistema de tabs
  authValue = 'oAuth2';

  properties: INodeProperties[] = [
    {
      displayName: 'Custom Scopes',
      name: 'customScopes',
      type: 'boolean',
      default: false,
      description: 'Define custom scopes',
    },
    {
      displayName: 'The default scopes needed for the node to work are already set. If you change these the node may not function correctly.',
      name: 'customScopesNotice',
      type: 'notice',
      default: '',
      displayOptions: {
        show: {
          customScopes: [true],
        },
      },
    },
    {
      displayName: 'Enabled Scopes',
      name: 'enabledScopes',
      type: 'string',
      displayOptions: {
        show: {
          customScopes: [true],
        },
      },
      default: defaultScopes.join(' '),
      description: 'Scopes that should be enabled',
    },
    {
      displayName: 'Scope',
      name: 'scope',
      type: 'hidden',
      default: '={{$self["customScopes"] ? $self["enabledScopes"] : "' + defaultScopes.join(' ') + '"}}',
    },
  ];
}

export const microsoftExcelOAuth2ApiCredentials = new MicrosoftExcelOAuth2Api();