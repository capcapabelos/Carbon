// lib/nodes/credentials/azure/MicrosoftAzureMonitorOAuth2Api.credentials.ts
/**
 * Microsoft Azure Monitor / CosmosDB Credentials — v2.0
 *
 * v2.0 CHANGES:
 * - Added explicit fields for both auth methods:
 *   1. Azure OAuth2 (clientId + clientSecret + tenantId) → Monitor, Management API
 *   2. CosmosDB SharedKey (account + key + database) → Direct CosmosDB access
 * - Added authMethod toggle
 * - Kept extends for workflow engine compatibility
 *
 * AUTH METHODS:
 * 1. Azure OAuth2 → client_credentials flow against management.azure.com
 * 2. CosmosDB SharedKey → HMAC-SHA256 signed REST requests
 */

import type { ICredentialType, INodeProperties } from '../types';

export class MicrosoftAzureMonitorOAuth2Api implements ICredentialType {
  name = 'microsoftAzureMonitorOAuth2Api';
  displayName = 'Microsoft Azure Monitor OAuth2 API';
  documentationUrl = 'https://docs.n8n.io/integrations/builtin/credentials/microsoft/';

  extends = ['microsoftOAuth2Api'];

  authValue = 'oAuth2';

  properties: INodeProperties[] = [
    // ================================================================
    // AUTH METHOD SELECTOR
    // ================================================================
    {
      displayName: 'Authentication Method',
      name: 'authMethod',
      type: 'options',
      default: 'cosmosSharedKey',
      description: 'Choose how to authenticate with Azure services',
      options: [
        { name: 'CosmosDB Shared Key', value: 'cosmosSharedKey' },
        { name: 'Azure OAuth2 (Client Credentials)', value: 'oauthApp' },
      ],
    },

    // ================================================================
    // COSMOS DB SHARED KEY FIELDS
    // ================================================================
    {
      displayName: 'Account Name',
      name: 'account',
      type: 'string',
      required: true,
      default: '',
      placeholder: 'mycosmosaccount',
      description: 'CosmosDB account name (the part before .documents.azure.com)',
      displayOptions: {
        show: {
          authMethod: ['cosmosSharedKey'],
        },
      },
    },
    {
      displayName: 'Primary Key',
      name: 'key',
      type: 'string',
      required: true,
      default: '',
      placeholder: 'Your CosmosDB primary or secondary key',
      description: 'Found in Azure Portal → CosmosDB → Keys',
      typeOptions: {
        password: true,
      },
      displayOptions: {
        show: {
          authMethod: ['cosmosSharedKey'],
        },
      },
    },
    {
      displayName: 'Database Name',
      name: 'database',
      type: 'string',
      required: true,
      default: '',
      placeholder: 'myDatabase',
      description: 'The CosmosDB database to connect to',
      displayOptions: {
        show: {
          authMethod: ['cosmosSharedKey'],
        },
      },
    },

    // ================================================================
    // AZURE OAUTH2 FIELDS (Client Credentials)
    // ================================================================
    {
      displayName: 'Client ID',
      name: 'clientId',
      type: 'string',
      required: true,
      default: '',
      placeholder: 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx',
      description: 'Application (client) ID from Azure Portal → App Registrations',
      displayOptions: {
        show: {
          authMethod: ['oauthApp'],
        },
      },
    },
    {
      displayName: 'Client Secret',
      name: 'clientSecret',
      type: 'string',
      required: true,
      default: '',
      placeholder: 'Your client secret value',
      description: 'Client secret from Azure Portal → Certificates & secrets',
      typeOptions: {
        password: true,
      },
      displayOptions: {
        show: {
          authMethod: ['oauthApp'],
        },
      },
    },
    {
      displayName: 'Tenant ID',
      name: 'tenantId',
      type: 'string',
      required: false,
      default: 'common',
      placeholder: 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx',
      description: 'Azure AD tenant ID. Use "common" for multi-tenant apps.',
      displayOptions: {
        show: {
          authMethod: ['oauthApp'],
        },
      },
    },
    {
      displayName: 'Subscription ID',
      name: 'subscriptionId',
      type: 'string',
      required: false,
      default: '',
      placeholder: 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx',
      description: 'Azure subscription ID (required for Monitor metrics queries)',
      displayOptions: {
        show: {
          authMethod: ['oauthApp'],
        },
      },
    },

    // ================================================================
    // SCOPE (hidden, auto-set based on auth method)
    // ================================================================
    {
      displayName: 'Scope',
      name: 'scope',
      type: 'hidden',
      default: 'openid offline_access https://management.azure.com/.default',
    },
  ];
}

export const microsoftAzureMonitorOAuth2ApiCredentials = new MicrosoftAzureMonitorOAuth2Api();