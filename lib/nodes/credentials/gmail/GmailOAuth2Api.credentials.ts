// lib/nodes/credentials/gmail/GmailOAuth2Api.credentials.ts

import type { ICredentialType, INodeProperties } from '@/lib/ai/tools/n8n/types';

const scopes = [
  'https://www.googleapis.com/auth/gmail.labels',
  'https://www.googleapis.com/auth/gmail.addons.current.action.compose',
  'https://www.googleapis.com/auth/gmail.addons.current.message.action',
  'https://mail.google.com/',
  'https://www.googleapis.com/auth/gmail.modify',
  'https://www.googleapis.com/auth/gmail.compose',
];

export class GmailOAuth2Api implements ICredentialType {
  name = 'gmailOAuth2';
  displayName = 'Gmail OAuth2 API';
  documentationUrl = 'https://docs.n8n.io/integrations/builtin/credentials/google/oauth-single-service/';
  authValue = 'oAuth2';
  extends = ['googleOAuth2Api'];
  
  properties: INodeProperties[] = [
    {
      displayName: 'Client ID',
      name: 'clientId',
      type: 'string',
      default: '',
      required: true,
      description: 'The Client ID from your Google Cloud Console',
    },
    {
      displayName: 'Client Secret',
      name: 'clientSecret',
      type: 'string',
      typeOptions: { password: true },
      default: '',
      required: true,
      description: 'The Client Secret from your Google Cloud Console',
    },
    {
      displayName: 'Scope',
      name: 'scope',
      type: 'hidden',
      default: scopes.join(' '),
    },
  ];
}

export const gmailOAuth2ApiCredentials = new GmailOAuth2Api();