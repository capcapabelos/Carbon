// lib/nodes/credentials/Webhook/JwtAuth.credentials.ts
// JWT Auth Credentials for Webhook

import type { ICredentialType, INodeProperties } from '@/lib/ai/tools/n8n/types';

export const jwtAuthCredentialsProperties: INodeProperties[] = [
  {
    displayName: 'Key Type',
    name: 'keyType',
    type: 'options',
    options: [
      {
        name: 'Passphrase',
        value: 'passphrase',
      },
      {
        name: 'PEM Key',
        value: 'pemKey',
      },
    ],
    default: 'passphrase',
    description: 'The type of key used for JWT verification',
  },
  {
    displayName: 'Secret',
    name: 'secret',
    type: 'string',
    typeOptions: {
      password: true,
    },
    default: '',
    required: true,
    displayOptions: {
      show: {
        keyType: ['passphrase'],
      },
    },
    description: 'The secret passphrase for JWT verification',
  },
  {
    displayName: 'Public Key',
    name: 'publicKey',
    type: 'string',
    typeOptions: {
      rows: 5,
    },
    default: '',
    required: true,
    displayOptions: {
      show: {
        keyType: ['pemKey'],
      },
    },
    description: 'The public key (PEM format) for JWT verification',
  },
  {
    displayName: 'Algorithm',
    name: 'algorithm',
    type: 'options',
    options: [
      { name: 'HS256', value: 'HS256' },
      { name: 'HS384', value: 'HS384' },
      { name: 'HS512', value: 'HS512' },
      { name: 'RS256', value: 'RS256' },
      { name: 'RS384', value: 'RS384' },
      { name: 'RS512', value: 'RS512' },
      { name: 'ES256', value: 'ES256' },
      { name: 'ES384', value: 'ES384' },
      { name: 'ES512', value: 'ES512' },
      { name: 'PS256', value: 'PS256' },
      { name: 'PS384', value: 'PS384' },
      { name: 'PS512', value: 'PS512' },
    ],
    default: 'HS256',
    description: 'The algorithm used for JWT signing',
  },
];

export class JwtAuth implements ICredentialType {
  name = 'jwtAuth';
  displayName = 'JWT Auth';
  documentationUrl = 'https://docs.n8n.io/integrations/builtin/credentials/jwt/';
  
  authValue = 'jwtAuth';
  
  properties: INodeProperties[] = jwtAuthCredentialsProperties;
}

export const jwtAuthCredentials = new JwtAuth();