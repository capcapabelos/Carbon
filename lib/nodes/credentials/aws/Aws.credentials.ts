// lib/nodes/credentials/aws/Aws.credentials.ts

import type { ICredentialType, INodeProperties } from '../types';

// Lista de regiones AWS
const awsRegions = [
  { name: 'US East (N. Virginia) - us-east-1', value: 'us-east-1' },
  { name: 'US East (Ohio) - us-east-2', value: 'us-east-2' },
  { name: 'US West (N. California) - us-west-1', value: 'us-west-1' },
  { name: 'US West (Oregon) - us-west-2', value: 'us-west-2' },
  { name: 'Africa (Cape Town) - af-south-1', value: 'af-south-1' },
  { name: 'Asia Pacific (Hong Kong) - ap-east-1', value: 'ap-east-1' },
  { name: 'Asia Pacific (Mumbai) - ap-south-1', value: 'ap-south-1' },
  { name: 'Asia Pacific (Osaka) - ap-northeast-3', value: 'ap-northeast-3' },
  { name: 'Asia Pacific (Seoul) - ap-northeast-2', value: 'ap-northeast-2' },
  { name: 'Asia Pacific (Singapore) - ap-southeast-1', value: 'ap-southeast-1' },
  { name: 'Asia Pacific (Sydney) - ap-southeast-2', value: 'ap-southeast-2' },
  { name: 'Asia Pacific (Tokyo) - ap-northeast-1', value: 'ap-northeast-1' },
  { name: 'Canada (Central) - ca-central-1', value: 'ca-central-1' },
  { name: 'Europe (Frankfurt) - eu-central-1', value: 'eu-central-1' },
  { name: 'Europe (Ireland) - eu-west-1', value: 'eu-west-1' },
  { name: 'Europe (London) - eu-west-2', value: 'eu-west-2' },
  { name: 'Europe (Milan) - eu-south-1', value: 'eu-south-1' },
  { name: 'Europe (Paris) - eu-west-3', value: 'eu-west-3' },
  { name: 'Europe (Stockholm) - eu-north-1', value: 'eu-north-1' },
  { name: 'Middle East (Bahrain) - me-south-1', value: 'me-south-1' },
  { name: 'South America (São Paulo) - sa-east-1', value: 'sa-east-1' },
];

export const awsCredentialsProperties: INodeProperties[] = [
  {
    displayName: 'Region',
    name: 'region',
    type: 'options',
    options: awsRegions,
    default: 'us-east-1',
    required: true,
    description: 'The AWS region',
  },
  {
    displayName: 'Access Key ID',
    name: 'accessKeyId',
    type: 'string',
    default: '',
    required: true,
    description: 'Your AWS Access Key ID',
  },
  {
    displayName: 'Secret Access Key',
    name: 'secretAccessKey',
    type: 'string',
    typeOptions: { password: true },
    default: '',
    required: true,
    description: 'Your AWS Secret Access Key',
  },
  // ========== Temporary Credentials Toggle ==========
  {
    displayName: 'Temporary Security Credentials',
    name: 'temporaryCredentials',
    type: 'boolean',
    default: false,
    description: 'Whether to use temporary credentials from AWS STS',
  },
  {
    displayName: 'Session Token',
    name: 'sessionToken',
    type: 'string',
    typeOptions: { password: true },
    default: '',
    displayOptions: {
      show: {
        temporaryCredentials: [true],
      },
    },
    description: 'The AWS session token for temporary credentials',
  },
  // ========== Custom Endpoints Toggle ==========
  {
    displayName: 'Custom Endpoints',
    name: 'customEndpoints',
    type: 'boolean',
    default: false,
    description: 'Whether to use custom service endpoints (for LocalStack, etc.)',
  },
  {
    displayName: 'DynamoDB Endpoint',
    name: 'dynamoDbEndpoint',
    type: 'string',
    default: '',
    placeholder: 'http://localhost:4566',
    displayOptions: {
      show: {
        customEndpoints: [true],
      },
    },
    description: 'Custom endpoint for DynamoDB',
  },
  {
    displayName: 'S3 Endpoint',
    name: 's3Endpoint',
    type: 'string',
    default: '',
    placeholder: 'http://localhost:4566',
    displayOptions: {
      show: {
        customEndpoints: [true],
      },
    },
    description: 'Custom endpoint for S3',
  },
  {
    displayName: 'SQS Endpoint',
    name: 'sqsEndpoint',
    type: 'string',
    default: '',
    placeholder: 'http://localhost:4566',
    displayOptions: {
      show: {
        customEndpoints: [true],
      },
    },
    description: 'Custom endpoint for SQS',
  },
  {
    displayName: 'SNS Endpoint',
    name: 'snsEndpoint',
    type: 'string',
    default: '',
    placeholder: 'http://localhost:4566',
    displayOptions: {
      show: {
        customEndpoints: [true],
      },
    },
    description: 'Custom endpoint for SNS',
  },
  {
    displayName: 'Lambda Endpoint',
    name: 'lambdaEndpoint',
    type: 'string',
    default: '',
    placeholder: 'http://localhost:4566',
    displayOptions: {
      show: {
        customEndpoints: [true],
      },
    },
    description: 'Custom endpoint for Lambda',
  },
  {
    displayName: 'STS Endpoint',
    name: 'stsEndpoint',
    type: 'string',
    default: '',
    placeholder: 'http://localhost:4566',
    displayOptions: {
      show: {
        customEndpoints: [true],
      },
    },
    description: 'Custom endpoint for STS',
  },
];

export class Aws implements ICredentialType {
  name = 'aws';
  displayName = 'AWS';
  documentationUrl = 'https://docs.n8n.io/integrations/builtin/credentials/aws/';
  authValue = 'iam';
  properties: INodeProperties[] = awsCredentialsProperties;
}

export const awsCredentials = awsCredentialsProperties;