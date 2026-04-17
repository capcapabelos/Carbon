// lib/nodes/credentials/azure/index.ts

export { MicrosoftAzureCosmosDbSharedKeyApi, microsoftAzureCosmosDbSharedKeyApiCredentials } from './MicrosoftAzureCosmosDbSharedKeyApi.credentials';
export { MicrosoftAzureMonitorOAuth2Api, microsoftAzureMonitorOAuth2ApiCredentials } from './MicrosoftAzureMonitorOAuth2Api.credentials';

import { MicrosoftAzureCosmosDbSharedKeyApi } from './MicrosoftAzureCosmosDbSharedKeyApi.credentials';
import { MicrosoftAzureMonitorOAuth2Api } from './MicrosoftAzureMonitorOAuth2Api.credentials';
import type { ICredentialType } from '../types';

export const azureCredentials: ICredentialType[] = [
  new MicrosoftAzureCosmosDbSharedKeyApi(),
  new MicrosoftAzureMonitorOAuth2Api(),
];

export const azureAuthValueMap: Record<string, string> = {
  sharedKey: 'microsoftAzureCosmosDbSharedKeyApi',
  oAuth2: 'microsoftAzureMonitorOAuth2Api',
};

export type AzureCredentialType = 'microsoftAzureCosmosDbSharedKeyApi' | 'microsoftAzureMonitorOAuth2Api';
