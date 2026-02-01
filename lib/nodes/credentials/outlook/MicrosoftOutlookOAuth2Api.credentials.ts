// lib/nodes/credentials/outlook/MicrosoftOutlookOAuth2Api.credentials.ts

import type { ICredentialType, INodeProperties } from '../types';

const scopes = [
  'openid',
  'offline_access',
  'Contacts.Read',
  'Contacts.ReadWrite',
  'Calendars.Read',
  'Calendars.Read.Shared',
  'Calendars.ReadWrite',
  'Mail.ReadWrite',
  'Mail.ReadWrite.Shared',
  'Mail.Send',
  'Mail.Send.Shared',
  'MailboxSettings.Read',
];

export class MicrosoftOutlookOAuth2Api implements ICredentialType {
  name = 'microsoftOutlookOAuth2Api';
  displayName = 'Microsoft Outlook OAuth2 API';
  documentationUrl = 'https://docs.n8n.io/integrations/builtin/credentials/microsoft/';
  
  extends = ['microsoftOAuth2Api'];

  // Para el sistema de tabs
  authValue = 'oAuth2';

  properties: INodeProperties[] = [
    {
      displayName: 'Scope',
      name: 'scope',
      type: 'hidden',
      default: scopes.join(' '),
    },
    {
      displayName: 'Use Shared Mailbox',
      name: 'useShared',
      type: 'boolean',
      default: false,
      description: 'Whether to use a shared mailbox',
    },
    {
      displayName: 'User Principal Name',
      name: 'userPrincipalName',
      type: 'string',
      default: '',
      displayOptions: {
        show: {
          useShared: [true],
        },
      },
      description: 'Target user\'s UPN or ID',
    },
  ];
}

export const microsoftOutlookOAuth2ApiCredentials = new MicrosoftOutlookOAuth2Api();