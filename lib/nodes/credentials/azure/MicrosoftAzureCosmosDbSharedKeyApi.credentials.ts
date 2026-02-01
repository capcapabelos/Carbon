// lib/nodes/credentials/azure/MicrosoftAzureCosmosDbSharedKeyApi.credentials.ts

import type { ICredentialType, INodeProperties } from '../types';

export class MicrosoftAzureCosmosDbSharedKeyApi implements ICredentialType {
  name = 'microsoftAzureCosmosDbSharedKeyApi';
  displayName = 'Microsoft Azure Cosmos DB API';
  documentationUrl = 'https://docs.n8n.io/integrations/builtin/credentials/azurecosmosdb/';
  icon = 'file:icons/azure.svg';

  // Para el sistema de tabs
  authValue = 'sharedKey';

  properties: INodeProperties[] = [
    {
      displayName: 'Account',
      name: 'account',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'mycosmosaccount',
      description: 'The Cosmos DB account name (the part before .documents.azure.com)',
    },
    {
      displayName: 'Key',
      name: 'key',
      type: 'string',
      typeOptions: { password: true },
      default: '',
      required: true,
      description: 'The primary or secondary key from Azure Portal',
    },
    {
      displayName: 'Database',
      name: 'database',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'myDatabase',
      description: 'The database name to connect to',
    },
  ];

  test = {
    request: {
      url: '=https://{{$credentials.account}}.documents.azure.com/dbs/{{$credentials.database}}/colls',
      method: 'GET',
    },
  };
}

export const microsoftAzureCosmosDbSharedKeyApiCredentials = new MicrosoftAzureCosmosDbSharedKeyApi();