// lib/nodes/credentials/s3/S3.credentials.ts
// Credencial S3 para endpoints S3-compatible (MinIO, DigitalOcean Spaces, Wasabi, etc.)

import type { ICredentialType, INodeProperties } from '../types';

export const s3CredentialsProperties: INodeProperties[] = [
  {
    displayName: 'S3 Endpoint',
    name: 'endpoint',
    type: 'string',
    default: '',
    placeholder: 'e.g. https://s3.amazonaws.com or https://minio.example.com:9000',
    description: 'The S3-compatible endpoint URL',
  },
  {
    displayName: 'Region',
    name: 'region',
    type: 'string',
    default: 'us-east-1',
    description: 'The AWS region or region identifier for the S3 service',
  },
  {
    displayName: 'Access Key ID',
    name: 'accessKeyId',
    type: 'string',
    default: '',
    required: true,
    description: 'The access key for authenticating with the S3 service',
  },
  {
    displayName: 'Secret Access Key',
    name: 'secretAccessKey',
    type: 'string',
    typeOptions: { password: true },
    default: '',
    required: true,
    description: 'The secret key for authenticating with the S3 service',
  },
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
  documentationUrl = 'https://docs.n8n.io/integrations/builtin/credentials/s3/';
  authValue = 's3';
  properties: INodeProperties[] = s3CredentialsProperties;
}

export const s3Credentials = s3CredentialsProperties;