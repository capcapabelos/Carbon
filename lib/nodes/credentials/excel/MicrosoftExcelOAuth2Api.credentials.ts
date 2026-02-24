// lib/nodes/credentials/excel/MicrosoftExcelOAuth2Api.credentials.ts
/**
 * Microsoft Excel Credentials — v2.0
 *
 * v2.0 CHANGES:
 * - Added explicit clientId, clientSecret, tenantId fields
 *   (previously inherited from microsoftOAuth2Api via `extends`,
 *    but getCredentialFields() doesn't resolve parent chains)
 * - Added accessToken as an alternative auth method (direct token)
 * - Added authMethod toggle so user can choose OAuth App vs Direct Token
 * - Kept extends for systems that DO resolve it (e.g. workflow engine)
 *
 * AUTH METHODS:
 * 1. OAuth App (clientId + clientSecret + tenantId) → client_credentials flow
 *    - User creates an Azure AD App Registration
 *    - Grants Files.ReadWrite, etc.
 *    - Worker uses client_credentials to obtain tokens
 *
 * 2. Direct Token (accessToken) → for testing or delegated access
 *    - User pastes a Graph API access token
 *    - Shorter-lived but simpler setup
 */

import type { ICredentialType, INodeProperties } from '../types';

const defaultScopes = ['openid', 'offline_access', 'Files.ReadWrite'];

export class MicrosoftExcelOAuth2Api implements ICredentialType {
  name = 'microsoftExcelOAuth2Api';
  displayName = 'Microsoft Excel OAuth2 API';
  documentationUrl = 'https://docs.n8n.io/integrations/builtin/credentials/microsoft/';

  extends = ['microsoftOAuth2Api'];

  // Para el sistema de tabs del SourceSetupWizard
  authValue = 'oAuth2';

  properties: INodeProperties[] = [
    // ================================================================
    // AUTH METHOD SELECTOR
    // ================================================================
    {
      displayName: 'Authentication Method',
      name: 'authMethod',
      type: 'options',
      default: 'oauthApp',
      description: 'Choose how to authenticate with Microsoft Graph',
      options: [
        { name: 'OAuth App (Client Credentials)', value: 'oauthApp' },
        { name: 'Access Token (Direct)', value: 'accessToken' },
      ],
    },

    // ================================================================
    // OAUTH APP FIELDS (Azure AD App Registration)
    // ================================================================
    {
      displayName: 'Client ID',
      name: 'clientId',
      type: 'string',
      required: true,
      default: '',
      placeholder: 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx',
      description: 'The Application (client) ID from Azure Portal → App Registrations',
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
      placeholder: 'common',
      description: 'Use "common" for multi-tenant apps, or your specific Azure AD tenant ID',
      displayOptions: {
        show: {
          authMethod: ['oauthApp'],
        },
      },
    },

    // ================================================================
    // DIRECT ACCESS TOKEN
    // ================================================================
    {
      displayName: 'Access Token',
      name: 'accessToken',
      type: 'string',
      required: true,
      default: '',
      placeholder: 'eyJ0eXAiOiJKV1QiLCJhbGci...',
      description: 'A valid Microsoft Graph API access token. Obtain from Azure Portal or OAuth Playground.',
      typeOptions: {
        password: true,
      },
      displayOptions: {
        show: {
          authMethod: ['accessToken'],
        },
      },
    },

    // ================================================================
    // SCOPES (advanced, hidden by default)
    // ================================================================
    {
      displayName: 'Custom Scopes',
      name: 'customScopes',
      type: 'boolean',
      default: false,
      description: 'Define custom scopes (advanced)',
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
  ];
}

export const microsoftExcelOAuth2ApiCredentials = new MicrosoftExcelOAuth2Api();