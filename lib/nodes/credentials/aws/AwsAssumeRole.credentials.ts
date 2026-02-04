// lib/nodes/credentials/aws/AwsAssumeRole.credentials.ts

import type { ICredentialType, INodeProperties } from '../types';

// Lista de regiones AWS
const awsRegions = [
  { name: 'US East (N. Virginia) - us-east-1', value: 'us-east-1' },
  { name: 'US East (Ohio) - us-east-2', value: 'us-east-2' },
  { name: 'US West (N. California) - us-west-1', value: 'us-west-1' },
  { name: 'US West (Oregon) - us-west-2', value: 'us-west-2' },
  { name: 'Europe (Frankfurt) - eu-central-1', value: 'eu-central-1' },
  { name: 'Europe (Ireland) - eu-west-1', value: 'eu-west-1' },
  { name: 'Europe (London) - eu-west-2', value: 'eu-west-2' },
  { name: 'Asia Pacific (Tokyo) - ap-northeast-1', value: 'ap-northeast-1' },
  { name: 'Asia Pacific (Singapore) - ap-southeast-1', value: 'ap-southeast-1' },
  { name: 'Asia Pacific (Sydney) - ap-southeast-2', value: 'ap-southeast-2' },
];

export const awsAssumeRoleCredentialsProperties: INodeProperties[] = [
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
    displayName: 'Role ARN',
    name: 'roleArn',
    type: 'string',
    default: '',
    required: true,
    placeholder: 'arn:aws:iam::123456789012:role/MyRole',
    description: 'The Amazon Resource Name (ARN) of the role to assume',
  },
  {
    displayName: 'External ID',
    name: 'externalId',
    type: 'string',
    default: '',
    description: 'A unique identifier that might be required when assuming a role in another account',
  },
  {
    displayName: 'Role Session Name',
    name: 'roleSessionName',
    type: 'string',
    default: 'n8n-session',
    required: true,
    description: 'An identifier for the assumed role session',
  },
  // ========== Authentication Method Toggle ==========
  {
    displayName: 'Use System Credentials',
    name: 'useSystemCredentials',
    type: 'boolean',
    default: false,
    description: 'Whether to use system/environment credentials instead of explicit keys',
  },
  {
    displayName: 'STS Access Key ID',
    name: 'stsAccessKeyId',
    type: 'string',
    default: '',
    displayOptions: {
      show: {
        useSystemCredentials: [false],
      },
    },
    description: 'Access Key ID for the IAM user that will assume the role',
  },
  {
    displayName: 'STS Secret Access Key',
    name: 'stsSecretAccessKey',
    type: 'string',
    typeOptions: { password: true },
    default: '',
    displayOptions: {
      show: {
        useSystemCredentials: [false],
      },
    },
    description: 'Secret Access Key for the IAM user that will assume the role',
  },
  // ========== Custom Endpoints Toggle ==========
  {
    displayName: 'Custom Endpoints',
    name: 'customEndpoints',
    type: 'boolean',
    default: false,
    description: 'Whether to use custom service endpoints',
  },
  {
    displayName: 'STS Endpoint',
    name: 'stsEndpoint',
    type: 'string',
    default: '',
    placeholder: 'https://sts.amazonaws.com',
    displayOptions: {
      show: {
        customEndpoints: [true],
      },
    },
    description: 'Custom endpoint for STS',
  },
];

export class AwsAssumeRole implements ICredentialType {
  name = 'awsAssumeRole';
  displayName = 'AWS Assume Role';
  documentationUrl = 'https://docs.n8n.io/integrations/builtin/credentials/aws/';
  authValue = 'assumeRole';
  properties: INodeProperties[] = awsAssumeRoleCredentialsProperties;
}

export const awsAssumeRoleCredentials = awsAssumeRoleCredentialsProperties;