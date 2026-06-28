// lib/nodes/credentials/s3/S3.credentials.ts
// Credencial S3 para endpoints S3-compatible (MinIO, DigitalOcean Spaces, Wasabi, etc.)

import type { ICredentialType, INodeProperties } from '../types';

export const s3CredentialsProperties: INodeProperties[] = [
  // ── Card: Connection settings ──
  {
    displayName: 'URL',
    name: 'url',
    type: 'string',
    default: 's3://',
    placeholder: 's3://',
    section: 'Connection settings',
    description: 'URL of the S3 bucket. Data connection supports the s3a protocol. Should contain a trailing slash.',
  },
  {
    displayName: 'S3 endpoint',
    name: 'endpoint',
    type: 'string',
    default: '',
    placeholder: 's3.amazonaws.com',
    section: 'Connection settings',
    description: 'The endpoint to use to access S3.',
  },
  {
    displayName: 'Region',
    name: 'region',
    type: 'string',
    default: 'us-east-1',
    section: 'Connection settings',
    description: 'The AWS region to use when configuring AWS services. This is required when using STS roles. Warning: Providing region together with an s3Endpoint also containing the region can cause failures.',
  },

  // ── Card: Credentials (dynamic — fields depend on the selected method) ──
  {
    displayName: 'Credentials',
    name: 'authMethod',
    type: 'options',
    section: 'Credentials',
    options: [
      { name: 'None', value: 'none' },
      { name: 'Access key and secret', value: 'accessKey' },
      // Not available yet — rendered greyed-out, matching Foundry.
      { name: 'Cloud identity', value: 'cloudIdentity', disabled: true },
      { name: 'OpenID Connect', value: 'oidc', disabled: true },
    ],
    default: 'none',
    description: 'How to authenticate against S3.',
  },
  {
    displayName: 'Access key ID',
    name: 'accessKeyId',
    type: 'string',
    default: '',
    section: 'Credentials',
    displayOptions: { show: { authMethod: ['accessKey'] } },
    description: 'The access key for authenticating with the S3 service.',
  },
  {
    displayName: 'Secret access key',
    name: 'secretAccessKey',
    type: 'string',
    typeOptions: { password: true },
    default: '',
    required: true,
    section: 'Credentials',
    displayOptions: { show: { authMethod: ['accessKey'] } },
    description: 'The secret key for authenticating with the S3 service.',
  },

  // ── Advanced (hidden in the source wizard; consumed by canvas executors) ──
  {
    displayName: 'Force Path Style',
    name: 'forcePathStyle',
    type: 'boolean',
    default: false,
    description: 'Whether to force path style URLs (required for some S3-compatible services like MinIO)',
  },
  {
    displayName: 'Ignore SSL Issues (Insecure)',
    name: 'ignoreSSLIssues',
    type: 'boolean',
    default: false,
    description: 'Whether to connect even if SSL certificate validation is not possible',
  },
];

export class S3 implements ICredentialType {
  name = 's3';
  displayName = 'S3';
  documentationUrl = '';
  authValue = 's3';
  properties: INodeProperties[] = s3CredentialsProperties;
}

export const s3Credentials = s3CredentialsProperties;
