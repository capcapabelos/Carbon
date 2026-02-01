// lib/nodes/credentials/microsoft-teams/MicrosoftTeamsOAuth2Api.credentials.ts

import type { ICredentialType, INodeProperties } from '../types';

const defaultScopes = [
  'openid',
  'offline_access',
  'User.Read.All',
  'Group.ReadWrite.All',
  'Chat.ReadWrite',
  'ChannelMessage.Read.All',
];

export class MicrosoftTeamsOAuth2Api implements ICredentialType {
  name = 'microsoftTeamsOAuth2Api';
  displayName = 'Microsoft Teams OAuth2 API';
  documentationUrl = 'https://docs.n8n.io/integrations/builtin/credentials/microsoft/';
  
  extends = ['microsoftOAuth2Api'];
  
  // Para el sistema de tabs
  authValue = 'oAuth2';

  properties: INodeProperties[] = [
    {
      displayName: 'Grant Type',
      name: 'grantType',
      type: 'hidden',
      default: 'authorizationCode',
    },
    {
      displayName: 'Authorization URL',
      name: 'authUrl',
      type: 'hidden',
      default: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    },
    {
      displayName: 'Access Token URL',
      name: 'accessTokenUrl',
      type: 'hidden',
      default: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    },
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
    {
      displayName: 'Auth URI Query Parameters',
      name: 'authQueryParameters',
      type: 'hidden',
      default: '',
    },
    {
      displayName: 'Authentication',
      name: 'authentication',
      type: 'hidden',
      default: 'body',
    },
  ];
}

export const microsoftTeamsOAuth2ApiCredentials = new MicrosoftTeamsOAuth2Api();