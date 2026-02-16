// lib/nodes/credentials/airtable/AirtableOAuth2Api.credentials.ts

import type { ICredentialType, INodeProperties } from '@/lib/canvas/types/index';

export class AirtableOAuth2Api implements ICredentialType {
  name = 'airtableOAuth2Api';
  displayName = 'Airtable OAuth2 API';
  documentationUrl = 'https://docs.n8n.io/integrations/builtin/credentials/airtable/';
  authValue = 'airtableOAuth2Api';
  
  properties: INodeProperties[] = [
    {
      displayName: 'Client ID',
      name: 'clientId',
      type: 'string',
      default: '',
      required: true,
      description: 'OAuth2 Client ID from Airtable',
    },
    {
      displayName: 'Client Secret',
      name: 'clientSecret',
      type: 'string',
      typeOptions: { password: true },
      default: '',
      required: true,
      description: 'OAuth2 Client Secret from Airtable',
    },
  ];
}

export const airtableOAuth2ApiCredentials = new AirtableOAuth2Api();