// lib/nodes/credentials/jira/JiraSoftwareServerApi.credentials.ts
// Credenciales para Jira Software Server API

import type { ICredentialType, INodeProperties } from '@/lib/canvas/types/index';

/**
 * Jira Software Server API Credentials
 */
export class JiraSoftwareServerApiCredentials implements ICredentialType {
  name = 'jiraSoftwareServerApi';
  displayName = 'Jira SW Server';
  documentationUrl = 'jira';
  
  // 🔥 authValue para que el loader lo indexe por servicio
  authValue = 'server';

  properties: INodeProperties[] = [
    {
      displayName: 'Email',
      name: 'email',
      type: 'string',
      placeholder: 'name@email.com',
      default: '',
    },
    {
      displayName: 'Password',
      name: 'password',
      typeOptions: {
        password: true,
      },
      type: 'string',
      default: '',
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
      auth: {
        username: '={{$credentials.email}}',
        password: '={{$credentials.password}}',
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

export const jiraSoftwareServerApiCredentials = new JiraSoftwareServerApiCredentials();
export default jiraSoftwareServerApiCredentials;
