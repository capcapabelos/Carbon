// lib/nodes/aws/certificateManager/AwsCertificateManager.node.ts
// Definición completa del nodo AWS Certificate Manager para n8n
// v1.0: Gestionar certificados SSL/TLS en ACM

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

// 🔥 Importar SVG directamente
const acmIcon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHhtbG5zOnhsaW5rPSJodHRwOi8vd3d3LnczLm9yZy8xOTk5L3hsaW5rIiBmaWxsPSIjZmZmIiBmaWxsLXJ1bGU9ImV2ZW5vZGQiIHN0cm9rZT0iIzAwMCIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBzdHJva2UtbGluZWpvaW49InJvdW5kIiB2aWV3Qm94PSIwIDAgODUgODUiPjx1c2UgeGxpbms6aHJlZj0iI2EiIHg9IjIuNSIgeT0iMi41Ii8+PHN5bWJvbCBpZD0iYSIgb3ZlcmZsb3c9InZpc2libGUiPjxnIHN0cm9rZT0ibm9uZSI+PHBhdGggZmlsbD0iIzc1OWMzZSIgZD0ibTgwIDQ3LjAwNS00MC4wMTIgNC45NjJWMjcuOTlMODAgMzIuOTUyeiIvPjxwYXRoIGZpbGw9IiM0YjYxMmMiIGQ9Im0wIDQ3LjAwNSAzOS45ODggNC45NjJWMjcuOTlMMCAzMi45NTJ6Ii8+PHBhdGggZmlsbD0iIzY0ODMzOSIgZD0iTTEwIDBoNjB2MTVIMTB6Ii8+PHBhdGggZmlsbD0iIzNjNDkyOSIgZD0ibTY1IDIwLTQ4Ljk3Ni4yMTJMMTAgMTVoNjB6Ii8+PHBhdGggZmlsbD0iIzY0ODMzOSIgZD0iTTEwIDY1aDYwdjE1SDEweiIvPjxwYXRoIGZpbGw9IiNiN2NhOWQiIGQ9Ik02NSA2MEgxNWwtNSA1aDYweiIvPjwvZz48L3N5bWJvbD48L3N2Zz4=';

/**
 * AWS Certificate Manager Node - Gestiona certificados SSL/TLS en ACM
 * Soporta: Delete, Get, Get Many, Get Metadata, Renew
 * Auth: AWS IAM y AWS Assume Role
 */
export const awsCertificateManagerNode: INodeTypeDescription = {
  displayName: 'AWS Certificate Manager',
  name: 'n8n-nodes-base.awsCertificateManager',
  icon: acmIcon,
  iconColor: '#FF9900',
  group: ['output'],
  version: [1],
  defaultVersion: 1,
  subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
  description: 'Sends data to AWS Certificate Manager',
  defaults: {
    name: 'AWS Certificate Manager',
  },

  // ============================================================================
  // CREDENTIALS
  // ============================================================================
  credentials: [
    {
      name: 'aws',
      displayName: 'AWS',
      required: true,
      displayOptions: {
        show: {
          authentication: ['iam'],
        },
      },
    },
    {
      name: 'awsAssumeRole',
      displayName: 'AWS Assume Role',
      required: true,
      displayOptions: {
        show: {
          authentication: ['assumeRole'],
        },
      },
    },
  ],

  inputs: ['main'],
  outputs: ['main'],

  codex: {
    categories: ['Development'],
    alias: ['acm', 'certificate', 'ssl', 'tls', 'aws', 'amazon'],
  },

  // ============================================================================
  // PROPERTIES
  // ============================================================================
  properties: [
    // ---------- Authentication ----------
    {
      displayName: 'Authentication',
      name: 'authentication',
      type: 'options',
      options: [
        {
          name: 'IAM',
          value: 'iam',
          description: 'Use AWS IAM credentials (Access Key + Secret)',
        },
        {
          name: 'Assume Role',
          value: 'assumeRole',
          description: 'Assume an IAM role via STS',
        },
      ],
      default: 'iam',
    },

    // ---------- Resource ----------
    {
      displayName: 'Resource',
      name: 'resource',
      type: 'options',
      noDataExpression: true,
      options: [
        {
          name: 'Certificate',
          value: 'certificate',
          description: 'Manage SSL/TLS certificates',
        },
      ],
      default: 'certificate',
    },

    // ============================================================================
    // CERTIFICATE OPERATIONS
    // ============================================================================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['certificate'],
        },
      },
      options: [
        {
          name: 'Delete',
          value: 'delete',
          description: 'Delete a certificate',
          action: 'Delete a certificate',
        },
        {
          name: 'Get',
          value: 'get',
          description: 'Get a certificate',
          action: 'Get a certificate',
        },
        {
          name: 'Get Many',
          value: 'getMany',
          description: 'Get many certificates',
          action: 'Get many certificates',
        },
        {
          name: 'Get Metadata',
          value: 'getMetadata',
          description: 'Get certificate metadata',
          action: 'Get certificate metadata',
        },
        {
          name: 'Renew',
          value: 'renew',
          description: 'Renew a certificate',
          action: 'Renew a certificate',
        },
      ],
      default: 'renew',
    },

    // ============================================================================
    // CERTIFICATE FIELDS
    // ============================================================================

    // Certificate ARN (shared across renew, get, delete, getMetadata)
    {
      displayName: 'Certificate ARN',
      name: 'certificateArn',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. arn:aws:acm:region:123456789012:certificate/12345678-1234-1234-1234-123456789012',
      description:
        'The ARN of the ACM certificate. Format: arn:aws:acm:region:account:certificate/certificate-id',
      displayOptions: {
        show: {
          resource: ['certificate'],
          operation: ['renew', 'get', 'delete', 'getMetadata'],
        },
      },
    },

    // ============================================================================
    // GET MANY FIELDS
    // ============================================================================

    // Return All toggle
    {
      displayName: 'Return All',
      name: 'returnAll',
      type: 'boolean',
      default: false,
      description: 'Whether to return all results or only up to a given limit',
      displayOptions: {
        show: {
          resource: ['certificate'],
          operation: ['getMany'],
        },
      },
    },

    // Limit
    {
      displayName: 'Limit',
      name: 'limit',
      type: 'number',
      default: 100,
      description: 'Max number of results to return',
      typeOptions: {
        minValue: 1,
        maxValue: 500,
      },
      displayOptions: {
        show: {
          resource: ['certificate'],
          operation: ['getMany'],
          returnAll: [false],
        },
      },
    },

    // Options for getMany
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add Option',
      default: {},
      displayOptions: {
        show: {
          resource: ['certificate'],
          operation: ['getMany'],
        },
      },
      options: [
        {
          displayName: 'Certificate Statuses',
          name: 'certificateStatuses',
          type: 'multiOptions',
          options: [
            { name: 'Expired', value: 'EXPIRED' },
            { name: 'Failed', value: 'FAILED' },
            { name: 'Inactive', value: 'INACTIVE' },
            { name: 'Issued', value: 'ISSUED' },
            { name: 'Pending Validation', value: 'PENDING_VALIDATION' },
            { name: 'Revoked', value: 'REVOKED' },
            { name: 'Validation Timed Out', value: 'VALIDATION_TIMED_OUT' },
          ],
          default: [],
          description: 'Filter the certificate list by status value',
        },
        {
          displayName: 'Extended Key Usage',
          name: 'extendedKeyUsage',
          type: 'multiOptions',
          options: [
            { name: 'Any', value: 'ANY' },
            { name: 'Code Signing', value: 'CODE_SIGNING' },
            { name: 'Custom', value: 'CUSTOM' },
            { name: 'Email Protection', value: 'EMAIL_PROTECTION' },
            { name: 'IPSEC End System', value: 'IPSEC_END_SYSTEM' },
            { name: 'IPSEC Tunnel', value: 'IPSEC_TUNNEL' },
            { name: 'IPSEC User', value: 'IPSEC_USER' },
            { name: 'None', value: 'NONE' },
            { name: 'OCSP Signing', value: 'OCSP_SIGNING' },
            { name: 'Time Stamping', value: 'TIME_STAMPING' },
            { name: 'TLS Web Client Authentication', value: 'TLS_WEB_CLIENT_AUTHENTICATION' },
            { name: 'TLS Web Server Authentication', value: 'TLS_WEB_SERVER_AUTHENTICATION' },
          ],
          default: [],
          description: 'Specify one or more ExtendedKeyUsage extension values',
        },
        {
          displayName: 'Key Types',
          name: 'keyTypes',
          type: 'multiOptions',
          options: [
            { name: 'EC Prime256v1', value: 'EC_prime256v1' },
            { name: 'EC Secp384r1', value: 'EC_secp384r1' },
            { name: 'EC Secp521r1', value: 'EC_secp521r1' },
            { name: 'RSA 1024', value: 'RSA_1024' },
            { name: 'RSA 2048', value: 'RSA_2048' },
            { name: 'RSA 4096', value: 'RSA_4096' },
          ],
          default: ['RSA_2048'],
          description: 'Specify one or more algorithms that can be used to generate key pairs',
        },
        {
          displayName: 'Key Usage',
          name: 'keyUsage',
          type: 'multiOptions',
          options: [
            { name: 'Any', value: 'ANY' },
            { name: 'Certificate Signing', value: 'CERTIFICATE_SIGNING' },
            { name: 'CRL Signing', value: 'CRL_SIGNING' },
            { name: 'Custom', value: 'CUSTOM' },
            { name: 'Data Encipherment', value: 'DATA_ENCIPHERMENT' },
            { name: 'Decipher Only', value: 'DECIPHER_ONLY' },
            { name: 'Digital Signature', value: 'DIGITAL_SIGNATURE' },
            { name: 'Encipher Only', value: 'ENCIPHER_ONLY' },
            { name: 'Key Agreement', value: 'KEY_AGREEMENT' },
            { name: 'Key Encipherment', value: 'KEY_ENCIPHERMENT' },
            { name: 'Non Repudiation', value: 'NON_REPUDIATION' },
          ],
          default: [],
          description: 'Specify one or more KeyUsage extension values',
        },
      ],
    },
  ],
};

export default awsCertificateManagerNode;
