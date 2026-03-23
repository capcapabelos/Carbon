// lib/nodes/credentials/azurestorage/AzureStorageSharedKeyApi.credentials.ts
import type { ICredentialType, ICredentialTestRequest } from '../types';

export class AzureStorageSharedKeyApi implements ICredentialType {
  name = 'azureStorageSharedKeyApi';
  displayName = 'Azure Storage (Shared Key)';
  authValue = 'sharedKey';
  documentationUrl = 'https://portal.azure.com';

  properties = [
    {
      displayName: 'Account Name',
      name: 'accountName',
      type: 'string' as const,
      default: '',
      required: true,
      placeholder: 'mystorageaccount',
      description: 'Azure Storage account name',
    },
    {
      displayName: 'Account Key',
      name: 'accountKey',
      type: 'string' as const,
      default: '',
      required: true,
      typeOptions: { password: true },
      description: 'Azure Storage account key (from Access Keys in Azure Portal)',
    },
    {
      displayName: 'Base URL',
      name: 'baseUrl',
      type: 'string' as const,
      default: '',
      placeholder: 'https://mystorageaccount.blob.core.windows.net',
      description: 'Optional custom endpoint (leave empty for default Azure endpoints)',
    },
  ];

  test: ICredentialTestRequest = {
    request: {
      method: 'POST',
      url: '/test-connection',
      body: { type: 'azurestorage' },
    },
  };
}

export const azureStorageSharedKeyApiCredentials = new AzureStorageSharedKeyApi();
