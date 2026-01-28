// lib/nodes/credentials/kafka/Kafka.credentials.ts

import type { ICredentialType, INodeProperties } from '@/lib/ai/tools/n8n/types';

export class Kafka implements ICredentialType {
  name = 'kafka';
  displayName = 'Kafka';
  documentationUrl = 'https://docs.n8n.io/integrations/builtin/credentials/kafka/';
  authValue = 'kafka';
  
  properties: INodeProperties[] = [
    {
      displayName: 'Client ID',
      name: 'clientId',
      type: 'string',
      default: 'n8n',
      required: true,
      description: 'Client identifier for this Kafka connection',
    },
    {
      displayName: 'Brokers',
      name: 'brokers',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'localhost:9092,broker2:9092',
      description: 'Comma-separated list of Kafka brokers (host:port)',
    },
    {
      displayName: 'SSL',
      name: 'ssl',
      type: 'boolean',
      default: true,
      description: 'Whether to use SSL/TLS for the connection',
    },
    {
      displayName: 'Authentication',
      name: 'authentication',
      type: 'boolean',
      default: false,
      description: 'Whether to use SASL authentication',
    },
    {
      displayName: 'SASL Mechanism',
      name: 'saslMechanism',
      type: 'options',
      displayOptions: {
        show: {
          authentication: [true],
        },
      },
      options: [
        { name: 'Plain', value: 'plain' },
        { name: 'SCRAM-SHA-256', value: 'scram-sha-256' },
        { name: 'SCRAM-SHA-512', value: 'scram-sha-512' },
      ],
      default: 'plain',
      description: 'SASL mechanism for authentication',
    },
    {
      displayName: 'Username',
      name: 'username',
      type: 'string',
      default: '',
      displayOptions: {
        show: {
          authentication: [true],
        },
      },
      description: 'SASL username',
    },
    {
      displayName: 'Password',
      name: 'password',
      type: 'string',
      typeOptions: { password: true },
      default: '',
      displayOptions: {
        show: {
          authentication: [true],
        },
      },
      description: 'SASL password',
    },
  ];
}

export const kafkaCredentials = new Kafka();