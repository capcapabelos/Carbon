// lib/nodes/credentials/airtable/AirtableApi.credentials.ts

import type { ICredentialType, INodeProperties } from '@/lib/canvas/types/index';

export class AirtableApi implements ICredentialType {
  name = 'airtableApi';
  displayName = 'Airtable API (Deprecated)';
  documentationUrl = 'https://docs.n8n.io/integrations/builtin/credentials/airtable/';
  authValue = 'apiKey';
  
  properties: INodeProperties[] = [
    {
      displayName: 'API Key',
      name: 'apiKey',
      type: 'string',
      typeOptions: { password: true },
      default: '',
      required: true,
      placeholder: 'key...',
      description: 'Deprecated: Use Personal Access Token instead',
    },
  ];
}

export const airtableApiCredentials = new AirtableApi();