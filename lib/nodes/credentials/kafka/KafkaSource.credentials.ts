// lib/nodes/credentials/kafka/KafkaSource.credentials.ts
// Apache Kafka SOURCE credential — Foundry-style (bootstrap servers + auth method).
// Independent of the legacy n8n `kafka` credential used by the canvas Kafka node.

import type { ICredentialType, INodeProperties } from '@/lib/canvas/types/index';

export class KafkaSource implements ICredentialType {
  name = 'kafkaSource';
  displayName = 'Apache Kafka';
  documentationUrl = 'https://kafka.apache.org/documentation/';
  authValue = 'kafkaSource';

  properties: INodeProperties[] = [
    // ── Card: Bootstrap servers ──
    {
      displayName: 'Bootstrap servers',
      name: 'bootstrapServers',
      type: 'stringList',
      default: [],
      required: true,
      section: 'Bootstrap servers',
      placeholder: 'example.com:9092',
      description: 'The bootstrap servers used to connect to the Kafka cluster.',
    },

    // ── Card: Credentials settings (auth method = radio grid) ──
    {
      displayName: 'Authentication',
      name: 'authMethod',
      type: 'options',
      section: 'Credentials settings',
      options: [
        { name: 'None', value: 'none' },
        { name: 'Username/Password', value: 'basic' },
        { name: 'Azure AD', value: 'azureAd' },
        { name: 'OAuth', value: 'oauth' },
      ],
      default: 'basic',
      description: 'The authentication mode used to connect to the Kafka cluster.',
    },

    // Username/Password
    {
      displayName: 'Username',
      name: 'username',
      type: 'string',
      default: '',
      required: true,
      section: 'Credentials settings',
      tag: 'username',
      encrypted: true,
      displayOptions: { show: { authMethod: ['basic'] } },
    },
    {
      displayName: 'Password',
      name: 'password',
      type: 'string',
      typeOptions: { password: true },
      default: '',
      required: true,
      section: 'Credentials settings',
      tag: 'password',
      displayOptions: { show: { authMethod: ['basic'] } },
    },

    // Azure AD (Event Hubs)
    {
      displayName: 'Azure AD notice',
      name: '_azureNotice',
      type: 'notice',
      default: '',
      section: 'Credentials settings',
      displayOptions: { show: { authMethod: ['azureAd'] } },
      description: 'The Azure AD authentication mode applies to the Kafka interface for Azure Event Hubs. This mode requires an Azure AD service principal. [Refer to the Azure documentation](https://learn.microsoft.com/azure/event-hubs/authenticate-application) for more information on how to create a service principal and set up access to Azure Event Hubs.',
    },
    {
      displayName: 'Tenant ID',
      name: 'tenantId',
      type: 'string',
      default: '',
      section: 'Credentials settings',
      displayOptions: { show: { authMethod: ['azureAd'] } },
    },
    {
      displayName: 'Client ID',
      name: 'clientId',
      type: 'string',
      default: '',
      section: 'Credentials settings',
      displayOptions: { show: { authMethod: ['azureAd'] } },
    },
    {
      displayName: 'Client secret',
      name: 'clientSecret',
      type: 'string',
      typeOptions: { password: true },
      default: '',
      required: true,
      section: 'Credentials settings',
      tag: 'AZURE_AD_CLIENT_SECRET',
      displayOptions: { show: { authMethod: ['azureAd'] } },
    },

    // OAuth (Client Credentials grant)
    {
      displayName: 'OAuth notice',
      name: '_oauthNotice',
      type: 'notice',
      default: '',
      section: 'Credentials settings',
      displayOptions: { show: { authMethod: ['oauth'] } },
      description: 'Access control to Kafka through OAuth currently only supports the Client Credentials grant type.',
    },
    {
      displayName: 'Client ID',
      name: 'oauthClientId',
      type: 'string',
      default: '',
      section: 'Credentials settings',
      placeholder: 'Client ID',
      displayOptions: { show: { authMethod: ['oauth'] } },
    },
    {
      displayName: 'Client secret',
      name: 'oauthClientSecret',
      type: 'string',
      typeOptions: { password: true },
      default: '',
      required: true,
      section: 'Credentials settings',
      tag: 'OAUTH_CLIENT_SECRET',
      displayOptions: { show: { authMethod: ['oauth'] } },
    },
    {
      displayName: 'Token Endpoint URI',
      name: 'tokenEndpointUri',
      type: 'string',
      default: '',
      section: 'Credentials settings',
      placeholder: 'Token Endpoint URI',
      displayOptions: { show: { authMethod: ['oauth'] } },
    },
    {
      displayName: 'Scopes',
      name: 'scopes',
      type: 'string',
      default: '',
      section: 'Credentials settings',
      placeholder: 'kafka-read',
      description: 'A list of scopes to request during the authorization process. Some sources may mandate requesting of specific scopes.',
      displayOptions: { show: { authMethod: ['oauth'] } },
    },
    {
      displayName: 'Configure SSL fields',
      name: 'configureSsl',
      type: 'boolean',
      widget: 'toggle',
      default: false,
      section: 'Credentials settings',
      displayOptions: { show: { authMethod: ['oauth'] } },
    },
    {
      displayName: 'Endpoint identification algorithm',
      name: 'sslEndpointAlgorithm',
      type: 'options',
      options: [
        { name: 'HTTPS', value: 'HTTPS' },
        { name: 'none', value: 'none' },
      ],
      default: 'HTTPS',
      section: 'Credentials settings',
      displayOptions: { show: { authMethod: ['oauth'], configureSsl: [true] } },
    },
  ];
}

export const kafkaSourceCredentials = new KafkaSource();
