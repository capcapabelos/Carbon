// lib/nodes/credentials/entra/MicrosoftEntraOAuth2Api.credentials.ts

import type { ICredentialType, INodeProperties } from '../types';

const defaultScopes = [
  'openid',
  'offline_access',
  'AccessReview.ReadWrite.All',
  'Directory.ReadWrite.All',
  'NetworkAccessPolicy.ReadWrite.All',
  'DelegatedAdminRelationship.ReadWrite.All',
  'EntitlementManagement.ReadWrite.All',
  'User.ReadWrite.All',
  'Directory.AccessAsUser.All',
  'Sites.FullControl.All',
  'GroupMember.ReadWrite.All',
];

export class MicrosoftEntraOAuth2Api implements ICredentialType {
  name = 'microsoftEntraOAuth2Api';
  displayName = 'Microsoft Entra ID (Azure Active Directory) API';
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

export const microsoftEntraOAuth2ApiCredentials = new MicrosoftEntraOAuth2Api();