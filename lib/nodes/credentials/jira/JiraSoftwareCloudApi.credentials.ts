// lib/nodes/credentials/jira/JiraSoftwareCloudApi.credentials.ts
// Credenciales para Jira Software Cloud API

import type { ICredentialType, INodeProperties } from '@/lib/canvas/types/index';

/**
 * Jira Software Cloud API Credentials
 */
export class JiraSoftwareCloudApiCredentials implements ICredentialType {
  name = 'jiraSoftwareCloudApi';
  displayName = 'Jira SW Cloud';
  documentationUrl = 'jira';
  
  // 🔥 authValue para que el loader lo indexe por servicio
  authValue = 'cloud';

  properties: INodeProperties[] = [
    {
      displayName: 'Email',
      name: 'email',
      type: 'string',
      placeholder: 'name@email.com',
      default: '',
    },
    {
      displayName: 'API Token',
      name: 'apiToken',
      type: 'string',
      typeOptions: {
        password: true,
      },
      default: '',
      description: 'Get your API token from https://id.atlassian.com/manage-profile/security/api-tokens',
    },
    {
      displayName: 'Domain',
      name: 'domain',
      type: 'string',
      default: '',
      placeholder: 'https://yourcompany.atlassian.net',
    },
  ];

  authenticate = {
    type: 'generic',
    properties: {
      auth: {
        username: '={{$credentials.email}}',
        password: '={{$credentials.apiToken}}',
      },
    },
  };

  test = {
    request: {
      baseURL: '={{$credentials?.domain}}',
      url: '/rest/api/2/myself',
    },
  };
}

export const jiraSoftwareCloudApiCredentials = new JiraSoftwareCloudApiCredentials();
export default jiraSoftwareCloudApiCredentials;
