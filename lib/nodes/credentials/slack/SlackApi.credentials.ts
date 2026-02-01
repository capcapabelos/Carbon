// lib/nodes/credentials/slack/SlackApi.credentials.ts
// Credenciales Slack API (Access Token)

import type { ICredentialType, INodeProperties } from '../types';

/**
 * Propiedades de las credenciales Slack API
 */
export const slackApiCredentialsProperties: INodeProperties[] = [
  {
    displayName: 'Access Token',
    name: 'accessToken',
    type: 'string',
    typeOptions: { 
      password: true,
    },
    default: '',
    required: true,
    placeholder: 'xoxb-...',
    description: 'Slack Bot or User access token',
  },
  {
    displayName: 'Signature Secret',
    name: 'signatureSecret',
    type: 'string',
    typeOptions: { 
      password: true,
    },
    default: '',
    description: 'The signature secret is used to verify the authenticity of requests sent by Slack',
  },
  {
    displayName: 'We strongly recommend setting up a <a href="https://docs.n8n.io/integrations/builtin/trigger-nodes/n8n-nodes-base.slacktrigger/#verify-the-webhook" target="_blank">signing secret</a> to ensure the authenticity of requests.',
    name: 'notice',
    type: 'notice',
    default: '',
    displayOptions: {
      show: {
        signatureSecret: [''],
      },
    },
  },
];

/**
 * Clase de credenciales Slack API
 */
export class SlackApi implements ICredentialType {
  name = 'slackApi';
  displayName = 'Slack API';
  documentationUrl = 'https://docs.n8n.io/integrations/builtin/credentials/slack/';
  properties: INodeProperties[] = slackApiCredentialsProperties;
  
  // Auth value para el mapeo
  authValue = 'accessToken';
  
  // Test de autenticación
  authenticate = {
    type: 'generic' as const,
    properties: {
      headers: {
        Authorization: '=Bearer {{$credentials.accessToken}}',
      },
    },
  };
  
  test = {
    request: {
      baseURL: 'https://slack.com',
      url: '/api/users.profile.get',
    },
    rules: [
      {
        type: 'responseSuccessBody' as const,
        properties: {
          key: 'error',
          value: 'invalid_auth',
          message: 'Invalid access token',
        },
      },
    ],
  };
}

/**
 * Instancia exportable de las credenciales
 */
export const slackApiCredentials = new SlackApi();

export default SlackApi;