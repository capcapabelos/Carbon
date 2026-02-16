// lib/nodes/credentials/airtable/AirtableTokenApi.credentials.ts

import type { ICredentialType, INodeProperties } from '@/lib/canvas/types/index';

export class AirtableTokenApi implements ICredentialType {
  name = 'airtableTokenApi';
  displayName = 'Airtable Personal Access Token';
  documentationUrl = 'https://docs.n8n.io/integrations/builtin/credentials/airtable/';
  authValue = 'airtableTokenApi';
  
  properties: INodeProperties[] = [
    {
      displayName: 'Personal Access Token',
      name: 'accessToken',
      type: 'string',
      typeOptions: { password: true },
      default: '',
      required: true,
      placeholder: 'pat...',
      description: 'Your Airtable Personal Access Token. Get it from airtable.com/create/tokens',
    },
  ];
}

export const airtableTokenApiCredentials = new AirtableTokenApi();