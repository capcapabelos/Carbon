// lib/nodes/credentials/jira/JiraSoftwareServerPatApi.credentials.ts
// Credenciales para Jira Software Server (PAT) API

import type { ICredentialType, INodeProperties } from '@/lib/canvas/types/index';

/**
 * Jira Software Server (PAT) API Credentials
 */
export class JiraSoftwareServerPatApiCredentials implements ICredentialType {
  name = 'jiraSoftwareServerPatApi';
  displayName = 'Jira SW Server (PAT)';
  documentationUrl = 'jira';
  
  // 🔥 authValue para que el loader lo indexe por servicio
  authValue = 'serverPat';

  properties: INodeProperties[] = [
    {
      displayName: 'Personal Access Token',
      name: 'personalAccessToken',
      typeOptions: {
        password: true,
      },
      type: 'string',
      default: '',
      description: 'Generate a PAT in Jira Server > Profile > Personal Access Tokens',
    },
    {
      displayName: 'Domain',
      name: 'domain',
      type: 'string',
      default: '',
      placeholder: 'https://jira.example.com',
    },
  ];

  authenticate = {
    type: 'generic',
    properties: {
      headers: {
        Authorization: '=Bearer {{$credentials.personalAccessToken}}',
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

export const jiraSoftwareServerPatApiCredentials = new JiraSoftwareServerPatApiCredentials();
export default jiraSoftwareServerPatApiCredentials;
